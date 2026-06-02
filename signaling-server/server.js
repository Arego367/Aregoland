/**
 * Arego Chat — Signaling Server v5
 *
 * HTTP:
 *  POST /code          → Kurzcode registrieren (in-memory, TTL 1h)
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
 *  POST /fsk/generate           → Freischaltcode generieren (intern)
 *  POST /fsk/redeem             → Freischaltcode einlösen
 *  POST /fsk/heartbeat          → FSK-Heartbeat (30-Tage-Frist)
 *  GET  /fsk/status/:id         → FSK-Status eines Spaces prüfen
 *
 *  POST /support               → Support-Nachricht als Forgejo-Issue/Kommentar
 *                                (anonym, optional Screenshots, 15-Min-Aggregation
 *                                über issue_number-Parameter vom Client gesteuert)
 *  POST /support/close         → Forgejo-Issue schließen (für KZ-Poller bei „erledigt")
 *
 *  POST /push/register          → Push-Token registrieren (ECDSA-signiert)
 *  POST /push/wakeup            → Leeren Wakeup-Push an Arego-ID senden
 *  DELETE /push/register        → Push-Token deregistrieren (ECDSA-signiert)
 *
 *  POST /prekeys               → Pre-Key-Bundle hochladen (ECDSA-signiert)
 *  GET  /prekeys/:aregolandId      → Pre-Key-Bundle abrufen (konsumiert einen One-Time-Pre-Key)
 *  DELETE /prekeys/:aregolandId    → Alle Pre-Keys löschen (ECDSA-signiert)
 *  POST /prekeys/replenish     → One-Time-Pre-Keys nachliefern
 *
 *  POST /child-settings/update          → Verwalter ändert Kind-Einstellung (ECDSA-signiert)
 *  POST /child-settings/approve-contact → Verwalter genehmigt fremden Kontakt für Kind (ECDSA-signiert)
 *  GET  /child-settings/audit/:child_id  → Audit-Log abrufen (Verwalter + Kind ab FSK 12)
 *  POST /child-settings/self-determination → Kind ab FSK 16 deaktiviert Verwalter-Zugriff
 *  GET  /child-settings/pending/:child_id → Ausstehende Sync-Einträge abholen + löschen
 *  GET  /child-settings/export/:child_id  → DSGVO Art. 20 Datenexport
 *  DELETE /child-settings/data/:child_id  → DSGVO Art. 17 Löschung ohne Vorbehalt
 *
 * WebSocket:
 *  Räume vom Typ "chat:…" / normale IDs → max 2 Peers (P2P Chat)
 *  Räume vom Typ "inbox:<aregolandId>"      → bis zu 50 Peers, Offline-Pufferung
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
import { WebSocketServer } from 'ws';
import { readFileSync, existsSync, statSync } from 'fs';
import { openDb } from './db.js';
import {
  testConnection as testStorage,
  uploadFile,
  getFileUrl,
  getUploadUrl,
  deleteFile,
  resolveSpaceAdapter,
  resolveCloudFolderAdapterChain,
  createStorageAdapter,
  defaultAdapter,
  ACCEPTED_STORAGE_PROVIDERS,
  KNOWN_STORAGE_PROVIDERS,
  ACCOUNT_BASED_PROVIDERS,
  DEFAULT_STORAGE_PROVIDER,
  maybeEncryptConfigJson,
  encryptConfigJson,
  hydrateAccountConfig,
} from './storage.js';
import { createHmac, randomBytes as nodeRandomBytes, createHash as nodeCreateHash, randomUUID } from 'crypto';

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
const FORGEJO_BASE = process.env.FORGEJO_BASE || 'https://forgejo.aregoland.de';
const FORGEJO_REPO = process.env.FORGEJO_REPO || 'Aregoland/aregoland';
const FORGEJO_SUPPORT_BOT_TOKEN = process.env.FORGEJO_SUPPORT_BOT_TOKEN || '';
const SUPPORT_LABEL_DEFAULTS = ['triage', 'support'];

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
  // public-main.tsx/nginx überschattet (→ toter Slug). 'signatur-pruefen' (1248b
  // Verifier), 'konto-loeschen' (statische Seite), 'get' (Empfänger-Seite 1254c).
  'signatur-pruefen', 'konto-loeschen', 'get',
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

async function initDb() {
  db = openDb(DB_PATH);
  // Migration (Aufgabe 1066): deutsche → englische Identifier in DB-Schema
  // Tabellen umbenennen, dann Spalten umbenennen — vor CREATE TABLE IF NOT EXISTS,
  // sonst kollidiert die neue Definition mit der alten Tabelle.
  try { db.run(`ALTER TABLE verwalter_audit_log RENAME TO guardian_audit_log`); } catch {}
  try { db.run(`ALTER TABLE verwalter_settings_sync RENAME TO guardian_settings_sync`); } catch {}
  try { db.run(`ALTER TABLE guardian_audit_log RENAME COLUMN verwalter_id TO guardian_id`); } catch {}
  try { db.run(`ALTER TABLE guardian_audit_log RENAME COLUMN kind_id TO child_id`); } catch {}
  try { db.run(`ALTER TABLE guardian_settings_sync RENAME COLUMN verwalter_id TO guardian_id`); } catch {}
  try { db.run(`ALTER TABLE guardian_settings_sync RENAME COLUMN kind_id TO child_id`); } catch {}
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
  // Spalten arego_id → aregoland_id in allen betroffenen Tabellen — vor CREATE TABLE IF NOT EXISTS.
  try { db.run(`ALTER TABLE user_auth RENAME COLUMN arego_id TO aregoland_id`); } catch {}
  try { db.run(`ALTER TABLE user_directory RENAME COLUMN arego_id TO aregoland_id`); } catch {}
  try { db.run(`ALTER TABLE push_tokens RENAME COLUMN arego_id TO aregoland_id`); } catch {}
  try { db.run(`ALTER TABLE pre_key_bundles RENAME COLUMN arego_id TO aregoland_id`); } catch {}
  // Aufgabe 1213: registration_id für libsignal X3DH (Multi-Device-Adressierung).
  // Bestandszeilen bekommen Default 0 — kein Re-Upload nötig, das Feld ist
  // für aktuellen Single-Device-Pfad unkritisch und wird beim nächsten
  // Bundle-Refresh (Signed-Pre-Key-Rotation alle 7 Tage) korrekt befüllt.
  try { db.run(`ALTER TABLE pre_key_bundles ADD COLUMN registration_id INTEGER NOT NULL DEFAULT 0`); } catch {}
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
      oeffentlich        INTEGER DEFAULT 1
    )
  `);
  // Aufgabe 1161: opaker Token für read-only iCalendar-Feed an Drittanbieter
  // (Apple Kalender / Google Calendar / Thunderbird). NULL = Toggle aus.
  try { db.run(`ALTER TABLE public_spaces ADD COLUMN caldav_token TEXT DEFAULT NULL`); } catch {}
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
  // Aufgabe 1209: Erbe-Übergabe nach Hard-Delete des Gründer-Kontos.
  // Wenn purgeSingleAregolandId(reason='unpaid') läuft, gehen die Räume des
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
  db.run(`
    CREATE TABLE IF NOT EXISTS user_directory (
      aregoland_id          TEXT PRIMARY KEY,
      display_name      TEXT DEFAULT '',
      first_name        TEXT DEFAULT '',
      last_name         TEXT DEFAULT '',
      nickname          TEXT DEFAULT '',
      public_key_jwk    TEXT DEFAULT NULL,
      updated_at        TEXT NOT NULL
    )
  `);
  // Migration: public_key_jwk Spalte
  try { db.run(`ALTER TABLE user_directory ADD COLUMN public_key_jwk TEXT DEFAULT NULL`); } catch {}
  // Aufgabe 283: Voll-starker Schlüssel-Anker — das nicht-durchsuchbare Gegenstück
  // zu user_directory. Die Aregoland-ID ist nur ein 48-Bit-Fingerabdruck; eine
  // gezielte Fälschung kostet ohne Anker „nur" ~2^48 Schlüsselerzeugungen. Hier
  // wird der VOLLE Public-Key jeder Identität beim ersten authentifizierten
  // Kontakt fest verankert (erster-gewinnt, unveränderlich), gegen den danach
  // exakt geprüft wird. Kinder stehen nie im Verzeichnis und der Verzeichnis-
  // Eintrag wird nach 3 Tagen Inaktivität gelöscht (siehe directoryCutoff) — diese
  // Tabelle ist daher bewusst getrennt, NICHT durchsuchbar und läuft NICHT ab. Sie
  // wird nur beim endgültigen Konto-Löschen mit-entfernt (DSGVO Art. 17). Erster-
  // gewinnt ist sicher: die ID IST der Fingerabdruck des Schlüssels, also kann es
  // nie zwei legitime Schlüssel für dieselbe ID geben — der Anker kann eine echte
  // Identität nie aussperren.
  db.run(`
    CREATE TABLE IF NOT EXISTS identity_key_anchors (
      aregoland_id    TEXT PRIMARY KEY,
      public_key_jwk  TEXT NOT NULL,
      created_at      TEXT NOT NULL
    )
  `);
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
  // Aufgabe 208c (Audit 6.34c): Schreib-/Lösch-Recht für Nachweis-Blobs an den
  // Hochlader binden. Der Server führt kein Mitglieder-Roster (Card 6.73/6.74),
  // also lässt sich Mitgliedschaft nicht serverseitig prüfen — der einzige
  // belastbare Eigentums-Nachweis ist: wer die Upload-URL geholt hat, darf auch
  // löschen. Beim Mint der Upload-URL ist die x-aregoland-id des Aufrufers
  // bekannt; sie wird hier pro s3Key festgehalten und beim Löschen erzwungen.
  db.run(`
    CREATE TABLE IF NOT EXISTS room_task_attachment_owners (
      s3_key       TEXT PRIMARY KEY,
      uploader_id  TEXT NOT NULL,
      created_at   TEXT NOT NULL
    )
  `);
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
      aregoland_id          TEXT PRIMARY KEY,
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
  // Migration: guardian_settings_allowed Spalte (Selbstbestimmung ab FSK 16)
  try { db.run(`ALTER TABLE user_auth ADD COLUMN guardian_settings_allowed INTEGER DEFAULT 1`); } catch {}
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

  // Verwalter-Audit-Log (nur Metadaten, keine Hashes — CR-1)
  db.run(`
    CREATE TABLE IF NOT EXISTS guardian_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guardian_id TEXT NOT NULL,
      child_id TEXT NOT NULL,
      aktion TEXT NOT NULL,
      kategorie TEXT NOT NULL,
      zeitstempel TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (guardian_id) REFERENCES user_auth(aregoland_id),
      FOREIGN KEY (child_id) REFERENCES user_auth(aregoland_id)
    )
  `);

  // Verwalter-Settings-Sync (Offline-Queue, sofort nach Abholung löschen — VG-1)
  db.run(`
    CREATE TABLE IF NOT EXISTS guardian_settings_sync (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      child_id TEXT NOT NULL,
      guardian_id TEXT NOT NULL,
      settings_kategorie TEXT NOT NULL,
      payload_encrypted TEXT NOT NULL,
      erstellt_am TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (child_id) REFERENCES user_auth(aregoland_id)
    )
  `);
  // Pending child_profile_sync — SQLite-Buffer bis ACK (max 48h TTL)
  db.run(`
    CREATE TABLE IF NOT EXISTS pending_child_sync (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_id TEXT NOT NULL,
      child_id TEXT NOT NULL,
      from_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Anruf-Erlaubnis-Scheine für offline Anrufer (84a). Reiner Zustellpuffer:
  // wird beim nächsten Inbox-Connect des Kontakts ausgeliefert UND sofort gelöscht
  // (delete-on-deliver). KEINE Kontaktliste — der Server merkt sich keine Beziehung,
  // nur den unzugestellten, vom Verwalter signierten Schein bis zur Auslieferung.
  db.run(`
    CREATE TABLE IF NOT EXISTS pending_call_permits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);

  // Migration: child_links Daten in user_auth übernehmen, dann Tabelle löschen
  try {
    const links = db.exec(`SELECT child_id, parent_id FROM child_links ORDER BY created_at`);
    if (links.length) {
      for (const row of links[0].values) {
        const [childId, parentId] = row;
        const existing = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [childId]);
        if (existing.length) {
          const v1 = existing[0].values[0][0];
          const v2 = existing[0].values[0][1];
          if (!v1) db.run(`UPDATE user_auth SET guardian_1 = ? WHERE aregoland_id = ?`, [parentId, childId]);
          else if (!v2 && v1 !== parentId) db.run(`UPDATE user_auth SET guardian_2 = ? WHERE aregoland_id = ?`, [parentId, childId]);
        }
      }
    }
    db.run(`DROP TABLE IF EXISTS child_links`);
  } catch {}
  // Aufgabe 25: LiveKit-Stub raus — alte Node-Registry aus dem Schema entfernen.
  // Calls laufen Mesh + Knoten-Fan-Out (Card 6.73), nicht über SFU.
  db.run(`DROP TABLE IF EXISTS livekit_nodes`);
  // Push-Tokens für Wakeup-Service (ARE-345)
  db.run(`
    CREATE TABLE IF NOT EXISTS push_tokens (
      aregoland_id     TEXT NOT NULL,
      token        TEXT NOT NULL,
      provider     TEXT NOT NULL CHECK(provider IN ('fcm')),
      updated_at   INTEGER NOT NULL,
      PRIMARY KEY (aregoland_id, token)
    )
  `);
  // Pre-Key Bundles für Signal Protocol (ARE-341)
  db.run(`
    CREATE TABLE IF NOT EXISTS pre_key_bundles (
      aregoland_id              TEXT PRIMARY KEY,
      identity_key              TEXT NOT NULL,
      registration_id           INTEGER NOT NULL DEFAULT 0,
      signed_pre_key_id         INTEGER NOT NULL,
      signed_pre_key            TEXT NOT NULL,
      signed_pre_key_signature  TEXT NOT NULL,
      one_time_pre_keys         TEXT DEFAULT '[]',
      updated_at                INTEGER NOT NULL
    )
  `);


  // MLS-KeyPackages pro Konto (Aufgabe 340b).
  // Primärschlüssel (aregoland_id) — in Aregoland ist eine aregolandId genau EIN
  // Gerät; weitere Geräte einer Person sind getrennte aregolandIds unter
  // demselben eudi_hash (eudi_identity_link), nicht ein device_id unter einer
  // aregolandId. Darum eine Zeile je aregolandId. `device_id` bleibt als Spalte
  // erhalten — es ist die libsignal-registrationId des publizierenden (= einzigen)
  // Geräts und geht in das Signaturschema ein, ist aber keine Fanout-Dimension.
  // Aufgabe 340b: alte Composite-PK (aregoland_id, device_id) wird verworfen. SQLite
  // kann keine PK per ALTER ändern, also die throwaway-Tabelle EINMALIG neu anlegen,
  // wenn noch die alte Composite-PK aktiv ist (KeyPackages werden beim nächsten Switch
  // ohnehin neu publiziert). Die Erkennung über sqlite_master sorgt dafür, dass der
  // DROP nur bei der Alt-Form greift und nicht bei jedem Server-Start die Pools leert.
  try {
    const schemaRows = db.exec(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'mls_key_packages'`
    );
    const tableSql = schemaRows.length && schemaRows[0].values.length
      ? String(schemaRows[0].values[0][0] || '')
      : '';
    if (/PRIMARY\s+KEY\s*\(\s*aregoland_id\s*,\s*device_id\s*\)/i.test(tableSql)) {
      db.run(`DROP TABLE IF EXISTS mls_key_packages`);
    }
  } catch {}
  db.run(`
    CREATE TABLE IF NOT EXISTS mls_key_packages (
      aregoland_id  TEXT NOT NULL,
      device_id     INTEGER NOT NULL,
      identity_key  TEXT NOT NULL,
      key_packages  TEXT DEFAULT '[]',
      updated_at    INTEGER NOT NULL,
      PRIMARY KEY (aregoland_id)
    )
  `);
  // EUDI Identity Link Table (Aufgabe 1070, Sub a)
  // Mapping eudi_hash → aregoland_id mit Flags is_primary / is_separated.
  // Constraints werden in Application-Logik durchgesetzt:
  //   – pro eudi_hash genau eine is_primary=1 Zeile unter is_separated=0
  //   – is_separated=1 darf parallel mehrfach existieren
  db.run(`
    CREATE TABLE IF NOT EXISTS eudi_identity_link (
      eudi_hash      TEXT NOT NULL,
      aregoland_id   TEXT NOT NULL,
      is_primary     INTEGER NOT NULL DEFAULT 0,
      is_separated   INTEGER NOT NULL DEFAULT 0,
      device_name    TEXT DEFAULT NULL,
      created_at     TEXT NOT NULL,
      last_seen_at   TEXT NOT NULL,
      attestation    TEXT DEFAULT NULL,
      PRIMARY KEY (eudi_hash, aregoland_id)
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
  db.run(`CREATE INDEX IF NOT EXISTS idx_eudi_identity_link_aregoland ON eudi_identity_link(aregoland_id)`);

  // Backfill: bestehende user_auth.eudi_hash-Einträge in eudi_identity_link überführen
  // (jeder als is_primary=1, is_separated=0 — Single-Device-Default).
  try {
    const legacyRows = db.exec(
      `SELECT ua.aregoland_id, ua.eudi_hash, ua.letzter_heartbeat
       FROM user_auth ua
       LEFT JOIN eudi_identity_link eil
         ON eil.aregoland_id = ua.aregoland_id AND eil.eudi_hash = ua.eudi_hash
       WHERE ua.eudi_hash IS NOT NULL AND eil.aregoland_id IS NULL`
    );
    if (legacyRows.length && legacyRows[0].values.length) {
      const now = new Date().toISOString();
      for (const [aregolandId, eudiHash, lastHeartbeat] of legacyRows[0].values) {
        const created = lastHeartbeat || now;
        db.run(
          `INSERT OR IGNORE INTO eudi_identity_link
             (eudi_hash, aregoland_id, is_primary, is_separated, device_name, created_at, last_seen_at)
           VALUES (?, ?, 1, 0, NULL, ?, ?)`,
          [eudiHash, aregolandId, created, lastHeartbeat || now]
        );
      }
    }
  } catch {}

  // Aufgabe 1175b: Hauptgerät-Markierung pro EUDI-Hash. Eine Zeile pro Aregoland-ID,
  // die aktuell als Hauptgerät markiert ist — die App-Logik garantiert max. eine
  // pro EUDI-Hash (Wechsel = DELETE der alten + INSERT der neuen unter dem gleichen
  // EUDI). Trägt die Sender-Keys-Erzeugung in 1175c.
  db.run(`
    CREATE TABLE IF NOT EXISTS aregoland_main_device (
      aregoland_id  TEXT PRIMARY KEY,
      device_pubkey TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    )
  `);

  // Aufgabe 1082: Community-Kalender-Abos (Privacy-Preserving)
  // Server speichert pro Raum eine Liste anonymer opaker Sub-Tokens.
  // Token → space_id, NIE Token → aregoland_id (sonst Privacy-Bruch).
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
    CREATE TABLE IF NOT EXISTS deleted_aregoland_ids (
      aregoland_id TEXT PRIMARY KEY,
      deleted_at   TEXT NOT NULL
    )
  `);
  // Aufgabe 1138: deletion_reason ('manual' | 'auto_cleanup' | 'unpaid') auf der
  // Tombstone-Zeile. Wird im computeStatsSnapshot nicht direkt ausgewertet
  // (Counter sitzen in lifetime_counters), erleichtert aber forensische Checks.
  try { db.run(`ALTER TABLE deleted_aregoland_ids ADD COLUMN deletion_reason TEXT DEFAULT NULL`); } catch {}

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
  // aregoland_id liefert die 3-Stufen-Eskalation (30d/90d-Fenster).
  db.run(`
    CREATE TABLE IF NOT EXISTS aregoland_soft_blocks (
      id            TEXT PRIMARY KEY,
      aregoland_id  TEXT NOT NULL,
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
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_soft_blocks_aregoland ON aregoland_soft_blocks(aregoland_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_soft_blocks_scope ON aregoland_soft_blocks(aregoland_id, scope, scope_target, status)`); } catch {}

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
      aregoland_id  TEXT NOT NULL,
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
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_bans_aid ON aregoland_space_bans(aregoland_id, status)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_bans_eudi ON aregoland_space_bans(eudi_hash, space_id, status)`); } catch {}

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

  // Aufgabe 1217e: Storage-Adapter-Foundation (Card 6.73 Sub e).
  // Pro Haus (room_id = '') und optional pro Raum (room_id = '<roomId>')
  // hinterlegbar. Aktuell vom UI gesetzt: nur 'aregoland-hetzner' — die
  // Schicht selbst kann mehr (siehe storage.js → KNOWN_STORAGE_PROVIDERS).
  // `config` ist JSON, für 'aregoland-hetzner' immer '{}' (S3-Creds kommen
  // aus Server-Env). Folge-Wellen mit OneDrive/Google Drive/NextCloud/
  // custom-s3 schalten weitere Werte für `provider` über die UI frei.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_storage_providers (
      space_id      TEXT NOT NULL,
      room_id       TEXT NOT NULL DEFAULT '',
      provider      TEXT NOT NULL DEFAULT 'aregoland-hetzner',
      config        TEXT NOT NULL DEFAULT '{}',
      updated_at    TEXT NOT NULL,
      updated_by    TEXT NOT NULL,
      PRIMARY KEY (space_id, room_id)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_storage_providers_space ON space_storage_providers(space_id)`); } catch {}

  // Aufgabe 1222b: Nutzer-Wolke — Ordner-Hierarchie und Datei-Metadaten pro
  // Nutzer (Card 10.5/10.7). Top-Ebene ist `parent_folder_id IS NULL`; jede
  // weitere Ebene verweist auf den Eltern-Ordner. Storage-Provider-Bindung
  // lebt am Top-Ordner — Unterordner erben über `resolveUserCloudAdapter`
  // ihren Provider vom obersten Vorfahren. Phase 1 unterstützt nur einen
  // einzelnen Provider pro Top-Ordner (Default `aregoland-hetzner`);
  // Phase 2 erweitert das auf eine Provider-Kette (siehe `10 Wolke.md` 10.2).
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_folders (
      id                   TEXT PRIMARY KEY,
      owner_aregoland_id   TEXT NOT NULL,
      parent_folder_id     TEXT,
      name                 TEXT NOT NULL,
      storage_provider     TEXT NOT NULL DEFAULT 'aregoland-hetzner',
      storage_config       TEXT NOT NULL DEFAULT '{}',
      created_at           TEXT NOT NULL,
      updated_at           TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_folders_owner_parent ON user_cloud_folders(owner_aregoland_id, parent_folder_id)`); } catch {}

  // Datei-Metadaten. Inhalt liegt clientseitig verschlüsselt im Storage unter
  // `storage_key`; der Server sieht nie den Plaintext. `name` und `mime_type`
  // sind ebenfalls Caller-Daten — der Client darf hier den verschlüsselten
  // Anzeigenamen oder den Klartext-Namen speichern (Phase 1: Klartext-Name,
  // Phase 4 evtl. verschlüsselt).
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_files (
      id                   TEXT PRIMARY KEY,
      owner_aregoland_id   TEXT NOT NULL,
      folder_id            TEXT NOT NULL,
      name                 TEXT NOT NULL,
      mime_type            TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes           INTEGER NOT NULL DEFAULT 0,
      storage_provider     TEXT NOT NULL DEFAULT 'aregoland-hetzner',
      storage_key          TEXT NOT NULL,
      created_at           TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_files_folder ON user_cloud_files(folder_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_files_owner ON user_cloud_files(owner_aregoland_id)`); } catch {}

  // ── Aufgabe 1226a: Replika-Bookkeeping pro Datei (Card 10.12) ──────────────
  //
  // Jede Datei kennt die Liste der Geräte, die sie lokal real halten. Wird vom
  // Commit-Endpoint (Upload-Gerät) und vom POST /user-cloud-file/:id/replica
  // (andere Geräte, die nachladen) gepflegt. Lese-Logik fragt die Liste ab und
  // zeigt online vs. offline an.
  //
  //  status: 'cached'  — Datei real im IndexedDB-Cache des Geräts
  //          'dropped' — Gerät hatte sie mal, ist aber raus (Quota/Manuell)
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_file_replicas (
      file_id      TEXT NOT NULL,
      aregoland_id TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'cached',
      updated_at   TEXT NOT NULL,
      PRIMARY KEY (file_id, aregoland_id)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_file_replicas_file ON user_cloud_file_replicas(file_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_file_replicas_device ON user_cloud_file_replicas(aregoland_id)`); } catch {}

  // ── Aufgabe 1253a: freie Schlagwort-Markierungen pro Nutzer-Wolke-Datei ───
  //
  // Tags sind Aregoland-Metadaten — beim E2E-Tresor verschlüsselt mit dem
  // nutzer-eigenen Cloud-Master-Key wäre nur dann sinnvoll, wenn der Server
  // sie nie sehen müsste. Da Filter (`?tag=…`) Server-seitige Selektion
  // braucht, bleiben Tags in Klartext in der Aregoland-DB (Trade-off wie
  // bei Datei-Namen — Card 10 E2E-Krypto-Sektion). Verschlüsselt liegen
  // weiterhin nur die Datei-Inhalte beim externen Provider.
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_file_tags (
      file_id    TEXT NOT NULL,
      tag        TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL,
      PRIMARY KEY (file_id, tag)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_file_tags_file ON user_cloud_file_tags(file_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_file_tags_tag ON user_cloud_file_tags(tag)`); } catch {}

  // ── Aufgabe 1254a: Direkt-Download-Link-Tokens (Card 10.x) ───────────────
  //
  // Pro Nutzer-Wolke-Datei kann der Owner einen oder mehrere "share tokens"
  // erzeugen. Token allein reicht für den Empfänger, um den WebRTC-Signal-
  // Endpoint zu öffnen — der eigentliche Inhalts-Schlüssel wandert getrennt
  // über den URL-Hash und sieht der Server nie. Bytes laufen P2P, der Server
  // ist nur Bridge.
  //
  // `sender_pubkey_fingerprint` ist ein optionaler Trust-Anker für die
  // Empfänger-Seite (Anzeige "von <Sender>"), pro Token gespeichert wie er
  // beim Anlegen war. `revoked_at` setzt der DELETE-Endpoint; aktive
  // Auflistung filtert auf `revoked_at IS NULL AND expires_at > now`.
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_share_tokens (
      token                       TEXT PRIMARY KEY,
      file_id                     TEXT NOT NULL,
      sender_aregoland_id         TEXT NOT NULL,
      sender_pubkey_fingerprint   TEXT,
      created_at                  TEXT NOT NULL,
      expires_at                  TEXT NOT NULL,
      revoked_at                  TEXT
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_share_tokens_file ON user_cloud_share_tokens(file_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_share_tokens_sender ON user_cloud_share_tokens(sender_aregoland_id)`); } catch {}

  // Aufgabe 1222d: Haus-Wolke — Ordner-Hierarchie und Datei-Metadaten pro
  // Haus (Card 6.74 / 10.7). Parallele Tabellen zur Nutzer-Wolke statt
  // owner_type-Spalte: das Permission-Modell unterscheidet sich fundamental
  // (Owner==Caller bei user-cloud vs. Rolle-basiert bei space-cloud), die
  // gemeinsame Schicht hätte fast keinen Code-Wiederverwendungs-Vorteil
  // gebracht. Storage-Adapter-Auflösung läuft über `resolveSpaceAdapter`
  // aus Card 6.73 Sub e (Haus-Binding, optional Raum-Override).
  // `created_by_aregoland_id` ist Audit-Spur — wer hat den Ordner / die
  // Datei angelegt. Für Filter-Zwecke ist `owner_space_id` der Schlüssel.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_folders (
      id                       TEXT PRIMARY KEY,
      owner_space_id           TEXT NOT NULL,
      parent_folder_id         TEXT,
      name                     TEXT NOT NULL,
      created_by_aregoland_id  TEXT NOT NULL,
      created_at               TEXT NOT NULL,
      updated_at               TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_folders_space_parent ON space_cloud_folders(owner_space_id, parent_folder_id)`); } catch {}

  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_files (
      id                       TEXT PRIMARY KEY,
      owner_space_id           TEXT NOT NULL,
      folder_id                TEXT NOT NULL,
      name                     TEXT NOT NULL,
      mime_type                TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes               INTEGER NOT NULL DEFAULT 0,
      storage_provider         TEXT NOT NULL DEFAULT 'aregoland-hetzner',
      storage_key              TEXT NOT NULL,
      created_by_aregoland_id  TEXT NOT NULL,
      created_at               TEXT NOT NULL,
      mls_epoch                INTEGER DEFAULT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_files_folder ON space_cloud_files(folder_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_files_space ON space_cloud_files(owner_space_id)`); } catch {}
  // 1224a: nullable MLS-Epoch der Verschlüsselung. NULL = Klartext (Phase-1-
  // Kompromiss, Pre-MLS oder Sub-MLS-Schwelle-Raum). Zahl = der Client kann
  // anhand der Epoche den cached MLS-Exporter-Schlüssel für Decrypt auflösen.
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN mls_epoch INTEGER DEFAULT NULL`); } catch {}

  // ── Aufgabe 1253a: freie Schlagwort-Markierungen pro Haus-Wolke-Datei ─────
  //
  // Spiegel zur Nutzer-Wolke-Tag-Tabelle. `created_by` ist die Aregoland-ID
  // des Mitglieds, das den Tag gesetzt hat (Audit-Spur — jedes schreibfähige
  // Mitglied darf tags an einer Haus-Wolke-Datei pflegen, unabhängig davon
  // wer sie hochgeladen hat).
  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_file_tags (
      file_id    TEXT NOT NULL,
      tag        TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL,
      PRIMARY KEY (file_id, tag)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_file_tags_file ON space_cloud_file_tags(file_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_file_tags_tag ON space_cloud_file_tags(tag)`); } catch {}

  // ── Aufgabe 1224b: Provider-Chain pro Top-Ordner (Card 10.2) ────────────
  //
  // Geordnete Provider-Liste pro Top-Ebene-Ordner (`parent_folder_id IS NULL`).
  // Phase-1-Schema hatte genau einen Provider pro Top-Ordner
  // (`user_cloud_folders.storage_provider`). Phase 2 ersetzt das durch eine
  // n-Eintrag-Liste mit Voll-Fallback. Pattern wie Disk-Pooling.
  //
  // Die alte `storage_provider`/`storage_config`-Spalte in `user_cloud_folders`
  // bleibt als Erst-Eintrag-Cache erhalten (Lese-Beschleuniger und Source-of-
  // Truth für die Migration); die Chain-Tabelle ist die Wahrheit beim Auflösen.
  //
  // Bei Haus-Wolke (`space_cloud_folders`) gab es bislang keinen Per-Top-Ordner-
  // Provider — die Bindung lebte am Haus (`space_storage_providers` aus 1217e).
  // Phase 2 schaltet den Per-Ordner-Modus auch dort frei; ohne Eintrag fällt
  // der Resolver auf das Haus-Binding zurück (siehe storage.js).
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_folder_providers (
      folder_id TEXT NOT NULL,
      position  INTEGER NOT NULL,
      provider  TEXT NOT NULL DEFAULT 'aregoland-hetzner',
      config    TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (folder_id, position)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_folder_providers_folder ON user_cloud_folder_providers(folder_id)`); } catch {}

  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_folder_providers (
      folder_id TEXT NOT NULL,
      position  INTEGER NOT NULL,
      provider  TEXT NOT NULL DEFAULT 'aregoland-hetzner',
      config    TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (folder_id, position)
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_folder_providers_folder ON space_cloud_folder_providers(folder_id)`); } catch {}

  // ── Aufgabe 1224c: Provider-Wallet (Nutzer-Accounts pro Anbieter) ────────
  //
  // Pro Nutzer eine Liste verbundener Anbieter-Accounts (OneDrive, Google
  // Drive, NextCloud). Credentials (Refresh-Token bei OAuth-Anbietern,
  // App-Password bei NextCloud) werden mit AES-256-GCM verschlüsselt
  // (`enc:v1:…`-Format wie bei Sub-d-Chain-Configs). Account-ID wird in der
  // Provider-Chain (`*_cloud_folder_providers.config`) als `{ "account_id":
  // "<uuid>" }` referenziert — siehe `hydrateAccountConfig` in storage.js.
  //
  // `label` ist der vom Nutzer wählbare Anzeigename (z.B. „Privat",
  // „Familie"); mehrere Accounts pro Anbieter sind erlaubt (z.B. zwei
  // Google-Drive-Accounts mit unterschiedlichen Konten).
  //
  // `last_test_ok` ist 1, wenn der letzte Verbindungstest erfolgreich war.
  // `last_test_at` ist der Zeitstempel des letzten Tests (ISO-String). Nutzer
  // sehen das in der UI, damit kaputte Verbindungen sichtbar sind.
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_provider_accounts (
      id                  TEXT PRIMARY KEY,
      owner_aregoland_id  TEXT NOT NULL,
      provider            TEXT NOT NULL,
      label               TEXT NOT NULL DEFAULT '',
      config              TEXT NOT NULL DEFAULT '{}',
      created_at          TEXT NOT NULL,
      updated_at          TEXT NOT NULL,
      last_test_at        TEXT NOT NULL DEFAULT '',
      last_test_ok        INTEGER NOT NULL DEFAULT 0
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_provider_accounts_owner ON user_cloud_provider_accounts(owner_aregoland_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_provider_accounts_owner_provider ON user_cloud_provider_accounts(owner_aregoland_id, provider)`); } catch {}

  // ── Aufgabe 1224c: OAuth-State-Cache (Cross-Site-Schutz) ─────────────────
  //
  // OAuth-Flow geht über Redirect: Frontend → Microsoft/Google → Callback an
  // Aregoland. Damit der Callback nicht hijacked werden kann (CSRF auf den
  // Code-Exchange), gibt der Server beim Start-Aufruf ein einmal-verwendbares
  // `state`-Token aus, das im Callback mitkommen muss. Tabelle hält den State
  // mit Zuordnung zu Aregoland-ID und Provider, plus Ablauf-Zeit (10 Min).
  // Verwendete Einträge werden sofort gelöscht (`consume`-Pattern).
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_oauth_states (
      state               TEXT PRIMARY KEY,
      owner_aregoland_id  TEXT NOT NULL,
      provider            TEXT NOT NULL,
      label               TEXT NOT NULL DEFAULT '',
      expires_at          INTEGER NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_oauth_states_owner ON user_cloud_oauth_states(owner_aregoland_id)`); } catch {}

  // ── Aufgabe 1224c: Lesezeichen-Modus pro Top-Ordner (Card 10.1 Modell b) ─
  //
  // Statt E2E-Tresor-Upload speichert der Nutzer im Lesezeichen-Modus nur
  // einen externen Share-Link beim Anbieter (OneDrive/Drive/NextCloud).
  // Aregoland zeigt die Datei an, hält aber keine eigene Kopie. UI macht den
  // Trade-off klar: keine Aregoland-Verschlüsselung — die Datei liegt unter
  // Hoheit des Anbieters. Setting hängt am Top-Ordner; Unterordner erben.
  try { db.run(`ALTER TABLE user_cloud_folders ADD COLUMN bookmark_mode INTEGER NOT NULL DEFAULT 0`); } catch {}
  // Datei-Spalte für den externen Share-Link. NULL = klassische Tresor-Datei,
  // gesetzt = Lesezeichen (keine Storage-Key-Roundtrip, keine Verschlüsselung).
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN external_url TEXT`); } catch {}

  // ── Aufgabe 1226b: Cross-Owner-Kopie + Lösch-Kennzeichen (Card 6.74/10.7)
  //
  // (1) Lösch-Kennzeichen — optionales ISO-Datum „darf ab dann gelöscht werden".
  //     Kein Auto-Delete, nur UI-Filter (Praxis-Use: 10-Jahre-Aufbewahrung).
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN deletable_after TEXT`); } catch {}
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN deletable_after TEXT`); } catch {}
  //
  // (2) Cross-Owner-Kopie. Sender (Haus-Admin) verschlüsselt die Datei
  //     zweimal: einmal MLS-Exporter für die Haus-Wolke (SCv1), einmal ECIES-
  //     ECDH-HKDF-AES-GCM für den Patienten (PWCv1). Server kopiert keine
  //     Bytes — er nimmt nur die beiden bereits hochgeladenen Storage-Keys
  //     entgegen und legt die zwei DB-Reihen + Cross-Referenzen an.
  //
  //     user_cloud_files-Eintrag des Patienten merkt sich Herkunft. Haus-Name
  //     wird denormalisiert mitgespeichert, damit die Anzeige „erhalten von
  //     Haus X am ..." auch dann funktioniert, wenn der Patient später aus
  //     dem Haus ausgetreten ist und das Haus für ihn nicht mehr auflösbar
  //     wäre.
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN source_space_id TEXT`); } catch {}
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN source_space_file_id TEXT`); } catch {}
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN source_space_name TEXT`); } catch {}
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN received_at TEXT`); } catch {}
  //
  //     Haus-Eintrag merkt sich, an wen die Cross-Owner-Kopie ging (Audit).
  //     `recipient_user_file_id` ist die Patient-seitige user_cloud_files.id
  //     — bei kaskadierender Löschung räumt der Server beide Reihen auf.
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN recipient_aregoland_id TEXT`); } catch {}
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN recipient_user_file_id TEXT`); } catch {}
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN recipient_received_at TEXT`); } catch {}
  //
  // (3) Lösch-Anfrage-Flow. Adressat fragt bei Haus die Löschung an;
  //     Admin sieht Marker am Eintrag, entscheidet annehmen oder ablehnen.
  //     Mechanik analog Mitglied-Anfragen (Card 6.7).
  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_file_delete_requests (
      id                         TEXT PRIMARY KEY,
      space_file_id              TEXT NOT NULL,
      owner_space_id             TEXT NOT NULL,
      requested_by_aregoland_id  TEXT NOT NULL,
      reason                     TEXT NOT NULL DEFAULT '',
      status                     TEXT NOT NULL DEFAULT 'pending',
      decided_by_aregoland_id    TEXT NOT NULL DEFAULT '',
      decided_at                 TEXT NOT NULL DEFAULT '',
      decided_reason             TEXT NOT NULL DEFAULT '',
      created_at                 TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_file_delete_requests_file ON space_cloud_file_delete_requests(space_file_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_file_delete_requests_space_status ON space_cloud_file_delete_requests(owner_space_id, status)`); } catch {}

  // ── Aufgabe 1229a: Datei-Signaturen (Card 10.8) ─────────────────────────
  //
  // Pro Datei (Nutzer-Wolke oder Haus-Wolke) eine oder mehrere ECDSA-
  // Signaturen. Foundation der EUDI-QES-Schicht — solange die echte EUDI-
  // Wallet noch nicht angebunden ist, signiert die Aregoland-Identität
  // selbst und der Server berechnet einen deterministischen Pseudo-Hash
  // im `eudi_hash`-Feld. Status `aregoland_stub` markiert: vorläufige
  // Aregoland-Signatur, kein QES nach eIDAS. Sobald die EUDI-Wallet-Welle
  // kommt, ersetzt der Wallet-Hash den Stub und der Status schaltet auf
  // `qes`; der Rest des Schemas und der Endpoints bleibt unverändert.
  //
  //   signature_format: 'pades' für PDFs (Embedding kommt mit echter
  //                     Wallet-Welle, Daten-Modell steht schon),
  //                     'detached' für alles andere (eigene .sig-JSON-
  //                     Hülle, kann über /file-signature/:id/blob
  //                     heruntergeladen werden).
  //   owner_type:       'user' (user_cloud_files) | 'space' (space_cloud_files)
  //   signature_blob:   Base64 der ECDSA-Signatur über den kanonischen
  //                     Sign-String (siehe POST /file-signature).
  //   file_hash:        Base64 der SHA-256 des Klartext-Inhalts (vom Client
  //                     erzeugt, da der Server die Bytes nie sieht).
  db.run(`
    CREATE TABLE IF NOT EXISTS file_signatures (
      id                   TEXT PRIMARY KEY,
      file_id              TEXT NOT NULL,
      owner_type           TEXT NOT NULL,
      owner_id             TEXT NOT NULL,
      signer_aregoland_id  TEXT NOT NULL,
      signature_format     TEXT NOT NULL DEFAULT 'detached',
      file_hash            TEXT NOT NULL,
      signature_blob       TEXT NOT NULL,
      eudi_hash            TEXT NOT NULL,
      eudi_hash_status     TEXT NOT NULL DEFAULT 'aregoland_stub',
      signed_at            TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_file_signatures_file ON file_signatures(file_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_file_signatures_owner ON file_signatures(owner_type, owner_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_file_signatures_signer ON file_signatures(signer_aregoland_id)`); } catch {}

  // ── Aufgabe 1242: Papierkorb pro Wolke (Card 10.16) ──────────────────────
  //
  // Soft-Delete pro Datei. Ein Wert in `deleted_at` (ISO-Timestamp) bedeutet:
  // Datei liegt im Papierkorb. Reguläre Listen-Endpoints filtern auf
  // `deleted_at IS NULL`; der Papierkorb-View liest nur Reihen mit gesetztem
  // `deleted_at`. Erst der Purge-Endpoint löscht den Provider-Eintrag und die
  // DB-Reihe endgültig — bei E2E-Tresor (Card 10.1 a) und Eigene-Infrastruktur
  // (c) erst hier der Storage-Roundtrip, bei Lesezeichen-Modus (b) reicht der
  // DB-Eintrag-Wegfall (Aregoland hat ohnehin nur den Link gespeichert).
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN deleted_at TEXT`); } catch {}
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN deleted_at TEXT`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_files_deleted ON user_cloud_files(owner_aregoland_id, deleted_at)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_files_deleted ON space_cloud_files(owner_space_id, deleted_at)`); } catch {}

  // ── Aufgabe 1243: Versionierung pro Wolke-Datei (Card 10.17) ─────────────
  //
  // Jede Datei-Änderung (neuer Upload mit demselben File-ID) legt automatisch
  // eine Versions-Reihe an. Die aktuelle (jüngste) Version lebt weiter in
  // `user_cloud_files` / `space_cloud_files`; alle älteren Versionen wandern
  // in die Versions-Tabellen.
  //
  // Aregoland-Linie (E2E): jede Version ist ein eigener verschlüsselter Blob
  // beim Provider mit eigenem `storage_key`. Der Server kennt den Klartext
  // nicht — er pflegt nur die Versions-Liste. Speicher-Verbrauch verdoppelt
  // sich pro Version; das ist dem Nutzer transparent (Versions-Sheet zeigt
  // Anzahl + Gesamt-Größe).
  //
  // Retention pro Datei:
  //   retention_mode = NULL   → Default aus user_cloud_settings nehmen
  //                  = 'all'  → alle behalten
  //                  = 'count'→ die letzten `retention_value` alten behalten
  //                  = 'days' → alte Versionen jünger als `retention_value` Tage behalten
  // Default für neuen Nutzer: `all` (Aras-Linie: der Nutzer entscheidet).
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_file_versions (
      id                   TEXT PRIMARY KEY,
      file_id              TEXT NOT NULL,
      owner_aregoland_id   TEXT NOT NULL,
      storage_provider     TEXT NOT NULL,
      storage_key          TEXT NOT NULL,
      mime_type            TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes           INTEGER NOT NULL DEFAULT 0,
      created_at           TEXT NOT NULL,
      archived_at          TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_file_versions_file ON user_cloud_file_versions(file_id, archived_at)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_user_cloud_file_versions_owner ON user_cloud_file_versions(owner_aregoland_id)`); } catch {}

  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_file_versions (
      id                        TEXT PRIMARY KEY,
      file_id                   TEXT NOT NULL,
      owner_space_id            TEXT NOT NULL,
      storage_provider          TEXT NOT NULL,
      storage_key               TEXT NOT NULL,
      mime_type                 TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes                INTEGER NOT NULL DEFAULT 0,
      mls_epoch                 INTEGER DEFAULT NULL,
      created_by_aregoland_id   TEXT NOT NULL,
      created_at                TEXT NOT NULL,
      archived_at               TEXT NOT NULL
    )
  `);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_file_versions_file ON space_cloud_file_versions(file_id, archived_at)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_space_cloud_file_versions_space ON space_cloud_file_versions(owner_space_id)`); } catch {}

  // Per-Datei-Retention (NULL = Default aus den Settings-Tabellen).
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN retention_mode TEXT`); } catch {}
  try { db.run(`ALTER TABLE user_cloud_files ADD COLUMN retention_value INTEGER`); } catch {}
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN retention_mode TEXT`); } catch {}
  try { db.run(`ALTER TABLE space_cloud_files ADD COLUMN retention_value INTEGER`); } catch {}

  // Default-Retention pro Nutzer und pro Haus.
  db.run(`
    CREATE TABLE IF NOT EXISTS user_cloud_settings (
      owner_aregoland_id        TEXT PRIMARY KEY,
      default_retention_mode    TEXT NOT NULL DEFAULT 'all',
      default_retention_value   INTEGER,
      updated_at                TEXT NOT NULL
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS space_cloud_settings (
      owner_space_id            TEXT PRIMARY KEY,
      default_retention_mode    TEXT NOT NULL DEFAULT 'all',
      default_retention_value   INTEGER,
      updated_by_aregoland_id   TEXT NOT NULL DEFAULT '',
      updated_at                TEXT NOT NULL
    )
  `);

  // ── Migration: Bestehende Top-Ordner bekommen eine Default-Chain ────────
  // Idempotent — nur Inserten, wenn noch keine Chain-Reihe für die Folder-ID
  // existiert.
  try {
    const orphanUserTops = db.exec(`
      SELECT id, storage_provider, storage_config FROM user_cloud_folders
       WHERE parent_folder_id IS NULL
         AND id NOT IN (SELECT folder_id FROM user_cloud_folder_providers)
    `);
    if (orphanUserTops.length && orphanUserTops[0].values.length) {
      for (const [folderId, provider, configJson] of orphanUserTops[0].values) {
        db.run(
          `INSERT INTO user_cloud_folder_providers (folder_id, position, provider, config) VALUES (?, 0, ?, ?)`,
          [folderId, provider || 'aregoland-hetzner', configJson || '{}'],
        );
      }
    }
  } catch (err) {
    console.error('[Cloud-1224b] User-Chain-Migration:', err.message);
  }
  try {
    // Bestehende Haus-Top-Ordner: Chain aus Haus-Binding seeden.
    // Mehrere Top-Ordner pro Haus bekommen je dieselbe Default-Chain — der
    // Verwalter kann das pro Top-Ordner danach abweichen.
    const orphanSpaceTops = db.exec(`
      SELECT scf.id, scf.owner_space_id
        FROM space_cloud_folders scf
       WHERE scf.parent_folder_id IS NULL
         AND scf.id NOT IN (SELECT folder_id FROM space_cloud_folder_providers)
    `);
    if (orphanSpaceTops.length && orphanSpaceTops[0].values.length) {
      for (const [folderId, spaceId] of orphanSpaceTops[0].values) {
        let provider = 'aregoland-hetzner';
        let configJson = '{}';
        try {
          const sr = db.exec(
            `SELECT provider, config FROM space_storage_providers WHERE space_id = ? AND room_id = ''`,
            [String(spaceId)],
          );
          if (sr.length && sr[0].values.length) {
            provider = String(sr[0].values[0][0]) || provider;
            configJson = String(sr[0].values[0][1] || '{}');
          }
        } catch {}
        db.run(
          `INSERT INTO space_cloud_folder_providers (folder_id, position, provider, config) VALUES (?, 0, ?, ?)`,
          [folderId, provider, configJson],
        );
      }
    }
  } catch (err) {
    console.error('[Cloud-1224b] Space-Chain-Migration:', err.message);
  }
}

// ── Konto-Löschung (Aufgabe 1137a) ────────────────────────────────────────────
// Gemeinsamer Pfad für: manueller Konto-Reset, Auto-Cleanup-Cron. Server-State
// wird minimal gehalten — alle Spuren der gelisteten Aregoland-IDs werden
// entfernt, eine Tombstone-Zeile pro ID verhindert das Resurrection-Szenario
// für offline-Geräte.

function isAregolandIdTombstoned(aregolandId) {
  try {
    const rows = db.exec(
      `SELECT 1 FROM deleted_aregoland_ids WHERE aregoland_id = ? LIMIT 1`,
      [aregolandId]
    );
    return !!(rows.length && rows[0].values.length);
  } catch {
    return false;
  }
}

// Findet den EUDI-Hash für eine Aregoland-ID — sowohl via eudi_identity_link
// (neues Multi-Device-Mapping) als auch über das Legacy-Feld user_auth.eudi_hash.
function findEudiHashForCleanup(aregolandId) {
  try {
    const linkRows = db.exec(
      `SELECT eudi_hash FROM eudi_identity_link WHERE aregoland_id = ? LIMIT 1`,
      [aregolandId]
    );
    if (linkRows.length && linkRows[0].values.length) {
      return linkRows[0].values[0][0];
    }
    const authRows = db.exec(
      `SELECT eudi_hash FROM user_auth WHERE aregoland_id = ? LIMIT 1`,
      [aregolandId]
    );
    if (authRows.length && authRows[0].values.length && authRows[0].values[0][0]) {
      return authRows[0].values[0][0];
    }
  } catch {}
  return null;
}

// Sammelt alle Aregoland-IDs, die zum Konto gehören (entweder via gemeinsamem
// EUDI-Hash oder — wenn kein EUDI verknüpft ist — nur die übergebene ID).
function collectAregolandIdsForDeletion(initiatorAregolandId) {
  const eudiHash = findEudiHashForCleanup(initiatorAregolandId);
  const ids = new Set([initiatorAregolandId]);
  if (eudiHash) {
    try {
      const linkRows = db.exec(
        `SELECT aregoland_id FROM eudi_identity_link WHERE eudi_hash = ?`,
        [eudiHash]
      );
      if (linkRows.length) {
        for (const row of linkRows[0].values) {
          if (row[0]) ids.add(row[0]);
        }
      }
      const legacyRows = db.exec(
        `SELECT aregoland_id FROM user_auth WHERE eudi_hash = ?`,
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
function pushAccountDeletedAndClose(aregolandId) {
  const sockets = onlineUsers.get(aregolandId);
  if (!sockets || !sockets.size) return;
  const payload = JSON.stringify({
    type: 'account_deleted',
    aregoland_id: aregolandId,
    timestamp: new Date().toISOString(),
  });
  for (const ws of Array.from(sockets)) {
    try { ws.send(payload); } catch {}
    try { ws.close(4010, 'Account deleted'); } catch {}
  }
}

// Entfernt alle Server-Spuren einer einzelnen Aregoland-ID. Idempotent.
async function purgeSingleAregolandId(aregolandId, { reason = 'unknown' } = {}) {
  // Backup-Blob aus Object Storage (Hetzner) entfernen, falls vorhanden
  try {
    const rows = db.exec(
      `SELECT backup_s3_key FROM user_auth WHERE aregoland_id = ? AND backup_s3_key IS NOT NULL`,
      [aregolandId]
    );
    if (rows.length && rows[0].values.length && rows[0].values[0][0]) {
      const key = rows[0].values[0][0];
      try { await deleteFile(key); } catch (err) {
        console.error('[Account-Delete] S3-Blob konnte nicht entfernt werden:', err.message);
      }
    }
  } catch {}

  // DB-Cleanup — alle Tabellen mit aregoland_id-Bezug
  try { db.run(`DELETE FROM user_directory WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  // Aufgabe 283: Voll-starken Schlüssel-Anker mit-entfernen (DSGVO Art. 17). Der
  // Tombstone verhindert Resurrection; eine neue Identität bekommt zwangsläufig
  // eine neue ID (= neuer Schlüssel-Fingerabdruck), daher gibt es keinen Konflikt.
  try { db.run(`DELETE FROM identity_key_anchors WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  try { db.run(`DELETE FROM push_tokens WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  try { db.run(`DELETE FROM pre_key_bundles WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  try { db.run(`DELETE FROM eudi_identity_link WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  // Aufgabe 1175b: Hauptgerät-Marker mit weg, falls vorhanden.
  try { db.run(`DELETE FROM aregoland_main_device WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  // Aufgabe 1226a: Replica-Bookkeeping des Geräts mit weg.
  try { db.run(`DELETE FROM user_cloud_file_replicas WHERE aregoland_id = ?`, [aregolandId]); } catch {}
  try { db.run(`DELETE FROM guardian_audit_log WHERE child_id = ? OR guardian_id = ?`, [aregolandId, aregolandId]); } catch {}
  try { db.run(`DELETE FROM guardian_settings_sync WHERE child_id = ? OR guardian_id = ?`, [aregolandId, aregolandId]); } catch {}
  try { db.run(`DELETE FROM pending_child_sync WHERE target_id = ? OR child_id = ? OR from_id = ?`, [aregolandId, aregolandId, aregolandId]); } catch {}
  try { db.run(`DELETE FROM pending_call_permits WHERE contact_id = ?`, [aregolandId]); } catch {}
  try { db.run(`DELETE FROM invite_registry WHERE founder_id = ?`, [aregolandId]); } catch {}
  try { db.run(`DELETE FROM join_requests WHERE user_id = ? OR gruender_id = ?`, [aregolandId, aregolandId]); } catch {}
  // Aufgabe 1209: Bei reason='unpaid' (Hard-Delete am Tag 37 der Pay-Achse,
  // siehe 9.12) bleiben die Räume des Gründers stehen und gehen in eine
  // 60-Tage-Erben-Übergabe-Frist mit 14-Tage-Pro-Erbe-Fenster. Erster Erbe
  // laut heirOrder (6.26) bzw. Admin-Fallback bekommt das Angebot. Cron-Tick
  // stuft weiter oder löscht nach 60 Tagen. Pay-Tick überspringt diese Räume
  // (paid_until eingefroren). Server kennt heirOrder + Mitglieder nicht (P2P)
  // — die Clients entscheiden lokal anhand des current_heir_index.
  // Bei anderen reasons (manual, auto_cleanup) gehen die Räume wie
  // bisher direkt mit weg — das ist die User-/System-bewusste Entscheidung,
  // den Account vollständig loszuwerden, da soll auch nichts hängenbleiben.
  if (reason === 'unpaid') {
    try {
      const spaceIds = new Set();
      try {
        const publicRows = db.exec(`SELECT space_id FROM public_spaces WHERE gruender_id = ?`, [aregolandId]);
        if (publicRows.length) {
          for (const row of publicRows[0].values) {
            if (row[0]) spaceIds.add(row[0]);
          }
        }
      } catch {}
      try {
        const subRows = db.exec(`SELECT space_id FROM space_subscriptions WHERE gruender_id = ?`, [aregolandId]);
        if (subRows.length) {
          for (const row of subRows[0].values) {
            if (row[0]) spaceIds.add(row[0]);
          }
        }
      } catch {}
      for (const spaceId of spaceIds) {
        insertFounderDeletion(spaceId, aregolandId, reason);
      }
      if (spaceIds.size > 0) {
        const nowIso = new Date().toISOString();
        for (const spaceId of spaceIds) {
          const fd = loadFounderDeletion(spaceId);
          if (!fd) continue;
          broadcastToAllOnline({
            type: 'space_founder_deleted',
            space_id: spaceId,
            old_founder_id: aregolandId,
            founder_deleted_at: fd.founder_deleted_at ?? nowIso,
            grace_ends_at: fd.grace_ends_at,
            current_heir_index: fd.current_heir_index,
            current_heir_window_ends_at: fd.current_heir_window_ends_at,
            reason,
          });
        }
      }
    } catch {}
  } else {
    try {
      const spaceRows = db.exec(`SELECT space_id FROM public_spaces WHERE gruender_id = ?`, [aregolandId]);
      if (spaceRows.length && spaceRows[0].values.length) {
        const spacesRemoved = spaceRows[0].values.length;
        for (const row of spaceRows[0].values) {
          const spaceId = row[0];
          if (!spaceId) continue;
          try { db.run(`DELETE FROM calendar_subscriptions WHERE space_id = ?`, [spaceId]); } catch {}
          try { db.run(`DELETE FROM calendar_feed WHERE space_id = ?`, [spaceId]); } catch {}
          try { db.run(`DELETE FROM fsk_approved_spaces WHERE space_id = ?`, [spaceId]); } catch {}
          try { db.run(`DELETE FROM public_space_urls WHERE space_id = ?`, [spaceId]); } catch {}
        }
        db.run(`DELETE FROM public_spaces WHERE gruender_id = ?`, [aregolandId]);
        try { db.run(`DELETE FROM space_subscriptions WHERE gruender_id = ?`, [aregolandId]); } catch {}
        bumpLifetimeCounter('spaces_deleted', spacesRemoved);
      }
      // Falls space_subscriptions ohne public_spaces-Eintrag existieren (rein
      // private Räume), separat aufräumen.
      try { db.run(`DELETE FROM space_subscriptions WHERE gruender_id = ?`, [aregolandId]); } catch {}
    } catch {}
  }
  // Verwalter-Verknüpfung in fremden user_auth-Zeilen lösen (Kind verliert Eltern,
  // wenn Eltern-Konto gelöscht wird).
  try { db.run(`UPDATE user_auth SET guardian_1 = NULL WHERE guardian_1 = ?`, [aregolandId]); } catch {}
  try { db.run(`UPDATE user_auth SET guardian_2 = NULL WHERE guardian_2 = ?`, [aregolandId]); } catch {}
  // 208c: Nachweis-Eigentums-Einträge dieses Hochladers lösen (reine Metadaten;
  // die Blobs selbst räumt der Haus-/Storage-Lösch-Pfad).
  try { db.run(`DELETE FROM room_task_attachment_owners WHERE uploader_id = ?`, [aregolandId]); } catch {}
  // Eigentlicher user_auth-Eintrag zuletzt
  try { db.run(`DELETE FROM user_auth WHERE aregoland_id = ?`, [aregolandId]); } catch {}

  // Tombstone setzen — verhindert Resurrection durch offline-Gerät.
  // Aufgabe 1138: deletion_reason für Forensik + Lifetime-Counter.
  const now = new Date().toISOString();
  try {
    db.run(
      `INSERT INTO deleted_aregoland_ids (aregoland_id, deleted_at, deletion_reason) VALUES (?, ?, ?)
       ON CONFLICT(aregoland_id) DO UPDATE SET
         deleted_at = excluded.deleted_at,
         deletion_reason = excluded.deletion_reason`,
      [aregolandId, now, reason]
    );
  } catch {}

  // Aufgabe 1138: Lifetime-Counter für Transparenz-Stats.
  // 'unpaid' (Aufgabe 1168 Sub b) bekommt einen eigenen Bucket, damit die 1138-Karte
  // sauber zwischen Inaktivitäts- und Zahlungs-Lösch unterscheiden kann.
  if (reason === 'auto_cleanup') {
    bumpLifetimeCounter('aregoland_ids_deleted_auto', 1);
  } else if (reason === 'unpaid') {
    bumpLifetimeCounter('aregoland_ids_deleted_unpaid', 1);
  } else if (reason === 'manual') {
    bumpLifetimeCounter('aregoland_ids_deleted_manual', 1);
  }

  // Online-Geräte aufräumen
  pushAccountDeletedAndClose(aregolandId);

  // In-Memory-Spuren räumen
  try { sessionsByAregolandId.delete(aregolandId); } catch {}
  try { onlineUsers.delete(aregolandId); } catch {}
  try { hiddenPresenceUsers.delete(aregolandId); } catch {}
}

// Endgültige Konto-Löschung: räumt alle Aregoland-IDs unter dem gemeinsamen
// EUDI-Hash; ohne EUDI nur die eine ID. Wird sowohl vom manuellen Reset
// (`POST /account/delete`) als auch vom Auto-Cleanup (Aufgabe 1137c) genutzt.
// `reason` fließt in den 1138-Lifetime-Counter.
async function deleteAccountForUser(initiatorAregolandId, { reason = 'manual' } = {}) {
  const { ids } = collectAregolandIdsForDeletion(initiatorAregolandId);
  for (const id of ids) {
    await purgeSingleAregolandId(id, { reason });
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
  const idsDeletedAuto = readLifetimeCounter('aregoland_ids_deleted_auto');
  const idsDeletedManual = readLifetimeCounter('aregoland_ids_deleted_manual');
  const idsDeletedUnpaid = readLifetimeCounter('aregoland_ids_deleted_unpaid');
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
  const subscriptionsActive = singleScalar(
    `SELECT COUNT(*) FROM space_subscriptions WHERE pay_status IN ('active','trial')`
  );
  const monthlyRevenueEstimate = subscriptionsActive;

  writeSnapshotValue('aregoland_ids_total_created', idsTotalCreated, now);
  writeSnapshotValue('aregoland_ids_active', idsActive, now);
  writeSnapshotValue('aregoland_ids_deleted_auto', idsDeletedAuto, now);
  writeSnapshotValue('aregoland_ids_deleted_manual', idsDeletedManual, now);
  writeSnapshotValue('aregoland_ids_deleted_unpaid', idsDeletedUnpaid, now);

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
      `SELECT aregoland_id, letzter_heartbeat, eudi_hash FROM user_auth`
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
    const res = db.exec(`SELECT aregoland_id, eudi_hash FROM eudi_identity_link`);
    linkRows = res.length ? res[0].values : [];
  } catch {
    linkRows = [];
  }
  const eudiByAregolandId = new Map(); // aregoland_id → eudi_hash
  for (const [id, hash] of linkRows) if (id && hash) eudiByAregolandId.set(id, hash);

  // Gruppen-MAX im Application-Code: pro EUDI-Hash das jüngste letzter_heartbeat.
  const groupMaxHb = new Map(); // eudi_hash → max ISO-Timestamp
  for (const [id, hb, legacyHash] of authRows) {
    const hash = eudiByAregolandId.get(id) || legacyHash;
    if (!hash || !hb) continue;
    const prev = groupMaxHb.get(hash);
    if (!prev || hb > prev) groupMaxHb.set(hash, hb);
  }

  const groupsToDelete = new Set();     // EUDI-Gruppen für 365d-Löschung
  const singlesToDelete = new Set();    // Aregoland-IDs ohne EUDI für 180d-Löschung

  for (const [aregolandId, hb, legacyHash] of authRows) {
    if (!aregolandId || !hb) continue;
    const hash = eudiByAregolandId.get(aregolandId) || legacyHash;
    const effectiveHb = hash ? (groupMaxHb.get(hash) || hb) : hb;
    const effectiveMs = Date.parse(effectiveHb);
    if (Number.isNaN(effectiveMs)) continue;

    const deleteCutoff = hash ? cutoffWithEudiMs : cutoffNoEudiMs;
    if (effectiveMs < deleteCutoff) {
      if (hash) groupsToDelete.add(hash);
      else singlesToDelete.add(aregolandId);
    }
  }

  let deleted = 0;
  // Pro EUDI-Gruppe genau einmal: ein beliebiger Member trägt die Löschung.
  // Hash-Spur in deleted_eudi_traces VOR der Löschung schreiben — purgeSingleAregolandId
  // räumt eudi_identity_link mit weg, danach wäre der Hash-Bezug nicht mehr da.
  for (const hash of groupsToDelete) {
    let initiator = null;
    for (const [id, , legacyHash] of authRows) {
      const h = eudiByAregolandId.get(id) || legacyHash;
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

// Berechnet den Pay-Status aus paid_until + aktuellem Status. Bleibt monoton:
// solange paid_until in der Zukunft, ist der Status active/trial; danach läuft die
// Karenz, dann die Sperre, dann der Lösch-Vormerk. Trial verhält sich nach
// Trial-Ablauf identisch zu paid-Ablauf (UX-fair: 7d Banner, 30d Sperre, Hard-Delete).
function computePayStatusFromExpiry(currentStatus, expiryIso, now = Date.now()) {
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
    const paidUntil = fields.paid_until ?? new Date(Date.now() + SPACE_TRIAL_DAYS * DAY_MS).toISOString();
    const payStatus = fields.pay_status ?? 'trial';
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
  try { db.run(`DELETE FROM space_subscriptions WHERE space_id = ?`, [spaceId]); } catch {}
  try { db.run(`DELETE FROM public_spaces WHERE space_id = ?`, [spaceId]); } catch {}
  try { db.run(`DELETE FROM calendar_subscriptions WHERE space_id = ?`, [spaceId]); } catch {}
  try { db.run(`DELETE FROM calendar_feed WHERE space_id = ?`, [spaceId]); } catch {}
  try { db.run(`DELETE FROM fsk_approved_spaces WHERE space_id = ?`, [spaceId]); } catch {}
  try { db.run(`DELETE FROM join_requests WHERE space_id = ?`, [spaceId]); } catch {}
  // Aufgabe 1207: aktiven Slug mit-entfernen, damit aregoland.eu/<slug> 404 gibt.
  try { db.run(`DELETE FROM public_space_urls WHERE space_id = ?`, [spaceId]); } catch {}
  bumpLifetimeCounter(reason === 'unpaid' ? 'spaces_deleted_unpaid' : 'spaces_deleted', 1);
}

async function runSpacePayStatusTickSubC() {
  if (!db) return { transitions: 0, deleted: 0 };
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

// Trägt eine Zeile ein. Wird aus purgeSingleAregolandId aufgerufen, wenn der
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
  try {
    db.run(`UPDATE public_spaces SET gruender_id = ? WHERE space_id = ?`, [newFounderId, spaceId]);
  } catch {}
  try {
    db.run(`UPDATE space_subscriptions SET gruender_id = ?, updated_at = ? WHERE space_id = ?`,
      [newFounderId, nowIso, spaceId]);
  } catch {}
  try {
    db.run(`UPDATE join_requests SET gruender_id = ? WHERE space_id = ? AND gruender_id = ?`,
      [newFounderId, spaceId, row.old_founder_id]);
  } catch {}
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
    aregoland_id: row[1],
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

function listSoftBlocksForUser(aregolandId, { includeInactive = false } = {}) {
  if (!db || !aregolandId) return [];
  const sql = includeInactive
    ? `SELECT id, aregoland_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at, revoked_by
       FROM aregoland_soft_blocks WHERE aregoland_id = ? ORDER BY set_at DESC`
    : `SELECT id, aregoland_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at, revoked_by
       FROM aregoland_soft_blocks WHERE aregoland_id = ? AND status = 'active' ORDER BY set_at DESC`;
  const res = db.exec(sql, [aregolandId]);
  if (!res.length) return [];
  return res[0].values.map(softBlockRowToObject);
}

// Liefert einen aktiven Block (nicht abgelaufen) für genau einen Scope + Target,
// oder null. Wird bei jeder Schreib-Operation aufgerufen (siehe /space-sync).
function findActiveSoftBlock(aregolandId, scope, scopeTarget) {
  if (!db || !aregolandId || !scope) return null;
  const nowIso = new Date().toISOString();
  const res = db.exec(
    `SELECT id, aregoland_id, scope, scope_target, reason, set_by, set_at, expires_at, status, revoked_at, revoked_by
     FROM aregoland_soft_blocks
     WHERE aregoland_id = ? AND scope = ? AND scope_target = ? AND status = 'active' AND expires_at > ?
     ORDER BY expires_at DESC LIMIT 1`,
    [aregolandId, scope, scopeTarget, nowIso]
  );
  if (!res.length || !res[0].values.length) return null;
  return softBlockRowToObject(res[0].values[0]);
}

// Counter pro Aregoland-ID innerhalb eines Zeitfensters — für die 3-Stufen-
// Eskalation. Zählt alle gesetzten (nicht widerrufenen) Blocks unabhängig vom
// Status, da auch abgelaufene Blocks für die Eskalation zählen.
function countSoftBlocksSince(aregolandId, sinceIso) {
  if (!db || !aregolandId) return 0;
  const res = db.exec(
    `SELECT COUNT(*) FROM aregoland_soft_blocks
     WHERE aregoland_id = ? AND status != 'revoked' AND set_at >= ?`,
    [aregolandId, sinceIso]
  );
  if (!res.length || !res[0].values.length) return 0;
  return res[0].values[0][0] | 0;
}

// Schlägt anhand der bestehenden Blocks die nächste Dauer vor (Tage).
// Stufe 1: 1–2 Tage frei wählbar (Default 1).
// Stufe 2: >=1 Soft-Block innerhalb 30 Tagen → 7 Tage.
// Stufe 3: >=1 Soft-Block innerhalb 90 Tagen ZUSÄTZLICH zu Stufe-2-Treffer → 30 Tage.
function suggestSoftBlockDurationDays(aregolandId) {
  const now = Date.now();
  const since30 = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since90 = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
  const count30 = countSoftBlocksSince(aregolandId, since30);
  const count90 = countSoftBlocksSince(aregolandId, since90);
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

function loadUserCloudSettings(ownerId) {
  const rows = db.exec(
    `SELECT default_retention_mode, default_retention_value FROM user_cloud_settings WHERE owner_aregoland_id = ?`,
    [String(ownerId)],
  );
  if (rows.length && rows[0].values.length) {
    const [mode, value] = rows[0].values[0];
    return {
      default_retention_mode: String(mode || 'all'),
      default_retention_value: value === null || value === undefined ? null : Number(value),
    };
  }
  return { default_retention_mode: 'all', default_retention_value: null };
}

function saveUserCloudSettings(ownerId, mode, value) {
  const nowIso = new Date().toISOString();
  // SQLite-UPSERT: zuerst INSERT OR IGNORE, dann UPDATE — funktioniert ohne
  // ON CONFLICT (sql.js folgt SQLite 3.x; ON CONFLICT wäre auch möglich).
  db.run(
    `INSERT OR IGNORE INTO user_cloud_settings (owner_aregoland_id, default_retention_mode, default_retention_value, updated_at)
       VALUES (?, ?, ?, ?)`,
    [String(ownerId), String(mode), value === null ? null : Number(value), nowIso],
  );
  db.run(
    `UPDATE user_cloud_settings SET default_retention_mode = ?, default_retention_value = ?, updated_at = ?
       WHERE owner_aregoland_id = ?`,
    [String(mode), value === null ? null : Number(value), nowIso, String(ownerId)],
  );
}

function loadSpaceCloudSettings(spaceId) {
  const rows = db.exec(
    `SELECT default_retention_mode, default_retention_value FROM space_cloud_settings WHERE owner_space_id = ?`,
    [String(spaceId)],
  );
  if (rows.length && rows[0].values.length) {
    const [mode, value] = rows[0].values[0];
    return {
      default_retention_mode: String(mode || 'all'),
      default_retention_value: value === null || value === undefined ? null : Number(value),
    };
  }
  return { default_retention_mode: 'all', default_retention_value: null };
}

function saveSpaceCloudSettings(spaceId, updatedBy, mode, value) {
  const nowIso = new Date().toISOString();
  db.run(
    `INSERT OR IGNORE INTO space_cloud_settings (owner_space_id, default_retention_mode, default_retention_value, updated_by_aregoland_id, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    [String(spaceId), String(mode), value === null ? null : Number(value), String(updatedBy || ''), nowIso],
  );
  db.run(
    `UPDATE space_cloud_settings SET default_retention_mode = ?, default_retention_value = ?, updated_by_aregoland_id = ?, updated_at = ?
       WHERE owner_space_id = ?`,
    [String(mode), value === null ? null : Number(value), String(updatedBy || ''), nowIso, String(spaceId)],
  );
}

function effectiveRetentionUser(file, ownerId) {
  if (file.retention_mode) {
    return { mode: file.retention_mode, value: file.retention_value };
  }
  const settings = loadUserCloudSettings(ownerId);
  return { mode: settings.default_retention_mode, value: settings.default_retention_value };
}
function effectiveRetentionSpace(file, spaceId) {
  if (file.retention_mode) {
    return { mode: file.retention_mode, value: file.retention_value };
  }
  const settings = loadSpaceCloudSettings(spaceId);
  return { mode: settings.default_retention_mode, value: settings.default_retention_value };
}

// Best-Effort Provider-Roundtrip: löscht das Storage-Blob, schluckt Fehler.
// (Bytes können beim Provider verwaisen, das ist im Zweifel kleiner als ein
// 500er an den Caller.)
async function bestEffortDeleteStorage(adapter, storageKey, logTag) {
  if (!adapter || !storageKey) return;
  try {
    await adapter.deleteFile(storageKey);
  } catch (err) {
    console.error(`[Cloud-1243] ${logTag} Storage-Löschung fehlgeschlagen:`, storageKey, err.message);
  }
}

// Cleanup nach Retention-Policy für die Versions-Tabelle einer Datei.
// `kind` = 'user' | 'space'. Liest die Versionen sortiert (neueste zuerst),
// entscheidet welche raus müssen, ruft `adapterResolver(version)` um an den
// passenden Storage-Adapter zu kommen und löscht Bytes + DB-Reihe.
async function applyVersionRetention(kind, fileId, ownerOrSpaceId, folderId, mode, value, adapterResolver) {
  if (!mode || mode === 'all') return { purged: 0 };
  const table = kind === 'space' ? 'space_cloud_file_versions' : 'user_cloud_file_versions';
  const ownerCol = kind === 'space' ? 'owner_space_id' : 'owner_aregoland_id';
  const rowsRaw = db.exec(
    `SELECT id, storage_provider, storage_key, archived_at FROM ${table}
       WHERE file_id = ? AND ${ownerCol} = ?
       ORDER BY archived_at DESC`,
    [String(fileId), String(ownerOrSpaceId)],
  );
  const versions = rowsRaw.length && rowsRaw[0].values.length ? rowsRaw[0].values : [];
  const victims = [];
  if (mode === 'count') {
    const keep = Math.max(0, Number(value) || 0);
    for (let i = keep; i < versions.length; i++) victims.push(versions[i]);
  } else if (mode === 'days') {
    const days = Math.max(0, Number(value) || 0);
    const cutoff = Date.now() - days * 86400_000;
    for (const v of versions) {
      const ts = Date.parse(String(v[3] || ''));
      if (!Number.isFinite(ts) || ts < cutoff) victims.push(v);
    }
  }
  let purged = 0;
  for (const v of victims) {
    const [versionId, provider, storageKey] = v;
    try {
      const adapter = adapterResolver(provider);
      await bestEffortDeleteStorage(adapter, String(storageKey), 'Retention');
    } catch {}
    db.run(`DELETE FROM ${table} WHERE id = ?`, [String(versionId)]);
    purged += 1;
  }
  return { purged };
}

// Zeile aus `user_cloud_folders` in das JSON-Objekt umwandeln, das der
// Endpoint zurückliefert. `parent_folder_id` ist `null` für Top-Ordner.
function cloudFolderRowToPublic(row) {
  const [id, ownerId, parentId, name, provider, configJson, createdAt, updatedAt, bookmarkMode] = row;
  let config = {};
  try { config = configJson ? JSON.parse(configJson) : {}; } catch { config = {}; }
  return {
    id: String(id),
    owner_aregoland_id: String(ownerId),
    parent_folder_id: parentId === null || parentId === undefined ? null : String(parentId),
    name: String(name),
    storage_provider: String(provider),
    storage_config: config,
    created_at: String(createdAt),
    updated_at: String(updatedAt),
    bookmark_mode: bookmarkMode === undefined ? false : Number(bookmarkMode) === 1,
  };
}
function cloudFileRowToPublic(row) {
  const [
    id, ownerId, folderId, name, mime, size, provider, key, createdAt,
    externalUrl,
    deletableAfter, sourceSpaceId, sourceSpaceFileId, sourceSpaceName, receivedAt,
    deletedAt,
    retentionMode, retentionValue,
  ] = row;
  return {
    id: String(id),
    owner_aregoland_id: String(ownerId),
    folder_id: String(folderId),
    name: String(name),
    mime_type: String(mime),
    size_bytes: Number(size) || 0,
    storage_provider: String(provider),
    storage_key: String(key),
    created_at: String(createdAt),
    external_url: externalUrl === null || externalUrl === undefined || externalUrl === ''
      ? null : String(externalUrl),
    // 1226b: Lösch-Kennzeichen — ISO-Datum oder null.
    deletable_after: deletableAfter === null || deletableAfter === undefined || deletableAfter === ''
      ? null : String(deletableAfter),
    // 1226b: Cross-Owner-Kopie-Herkunft. Wenn source_space_id gesetzt ist,
    // ist dieser Eintrag eine Patient-Kopie aus einer Haus-Wolke. Der Client
    // erkennt daran das PWCv1-Blob-Layout und nimmt den Cross-Owner-Decrypt-
    // Pfad statt cloud-crypto.
    source_space_id: sourceSpaceId === null || sourceSpaceId === undefined || sourceSpaceId === ''
      ? null : String(sourceSpaceId),
    source_space_file_id: sourceSpaceFileId === null || sourceSpaceFileId === undefined || sourceSpaceFileId === ''
      ? null : String(sourceSpaceFileId),
    source_space_name: sourceSpaceName === null || sourceSpaceName === undefined || sourceSpaceName === ''
      ? null : String(sourceSpaceName),
    received_at: receivedAt === null || receivedAt === undefined || receivedAt === ''
      ? null : String(receivedAt),
    // 1242: Soft-Delete-Marker. NULL = aktive Datei, ISO-Timestamp = im Papierkorb.
    deleted_at: deletedAt === null || deletedAt === undefined || deletedAt === ''
      ? null : String(deletedAt),
    // 1243: Per-Datei-Retention-Override. NULL = Default aus user_cloud_settings.
    retention_mode: retentionMode === null || retentionMode === undefined || retentionMode === ''
      ? null : String(retentionMode),
    retention_value: retentionValue === null || retentionValue === undefined
      ? null : Number(retentionValue),
  };
}

// 1226b: Eingang-Ordner für Cross-Owner-Kopien.
//
// Eintreffende Patient-Kopien landen in einem auto-angelegten Top-Ordner
// namens „Eingang" beim Empfänger. Der Ordner wird beim ersten Eingang
// angelegt (Provider `aregoland-hetzner` als Server-verwalteter Default —
// das Cross-Owner-Blob liegt im Aregoland-Speicher, weil der Sender keine
// Hoheit über die Provider-Kette des Empfängers hat). Der Patient kann den
// Inhalt später in eigene Ordner verschieben — dann läuft eine Storage-
// Copy via dem normalen move-Pfad (Folge-Welle, hier nicht nötig).
const CROSS_OWNER_INBOX_NAME = 'Eingang';
function ensureUserCloudInboxFolder(ownerId) {
  const existing = db.exec(
    `SELECT id FROM user_cloud_folders
       WHERE owner_aregoland_id = ?
         AND parent_folder_id IS NULL
         AND name = ?`,
    [String(ownerId), CROSS_OWNER_INBOX_NAME],
  );
  if (existing.length && existing[0].values.length) {
    return String(existing[0].values[0][0]);
  }
  const folderId = generateCloudFolderId();
  const nowIso = new Date().toISOString();
  db.run(
    `INSERT INTO user_cloud_folders
       (id, owner_aregoland_id, parent_folder_id, name, storage_provider, storage_config, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, '{}', ?, ?)`,
    [folderId, String(ownerId), CROSS_OWNER_INBOX_NAME, DEFAULT_STORAGE_PROVIDER, nowIso, nowIso],
  );
  db.run(
    `INSERT INTO user_cloud_folder_providers (folder_id, position, provider, config) VALUES (?, 0, ?, '{}')`,
    [folderId, DEFAULT_STORAGE_PROVIDER],
  );
  return folderId;
}

// 1226b: Lösch-Kennzeichen — Validierung des Caller-Werts.
// Liefert ISO-String wenn das Datum parsbar ist, leeren String wenn der
// Caller explizit null/'' setzt (= zurücknehmen), oder `false` bei
// ungültigem Input (Endpoint antwortet 400).
function normalizeDeletableAfter(value) {
  if (value === undefined) return ''; // nicht gesetzt = unverändert
  if (value === null || value === '') return ''; // explizit zurücknehmen
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return '';
  const t = Date.parse(trimmed);
  if (!Number.isFinite(t)) return false;
  return new Date(t).toISOString();
}

// Kanonische Spalten-Liste für SELECTs auf user_cloud_files — passt zu
// cloudFileRowToPublic. Konstant gehalten, damit Updates an der Spalten-Liste
// an einer einzigen Stelle nachziehen.
const USER_CLOUD_FILE_COLUMNS = `
  id, owner_aregoland_id, folder_id, name, mime_type, size_bytes,
  storage_provider, storage_key, created_at, external_url,
  deletable_after, source_space_id, source_space_file_id, source_space_name, received_at,
  deleted_at,
  retention_mode, retention_value
`;

// Ordner aus DB lesen — null wenn nicht vorhanden oder falscher Owner.
function findCloudFolder(folderId, ownerId) {
  if (!folderId) return null;
  const rows = db.exec(
    `SELECT id, owner_aregoland_id, parent_folder_id, name, storage_provider, storage_config, created_at, updated_at, bookmark_mode
       FROM user_cloud_folders WHERE id = ?`,
    [String(folderId)],
  );
  if (!rows.length || !rows[0].values.length) return null;
  const folder = cloudFolderRowToPublic(rows[0].values[0]);
  if (ownerId && folder.owner_aregoland_id !== String(ownerId)) return null;
  return folder;
}

// Top-Ordner zur folderId finden — folgt parent_folder_id bis NULL. Wirft bei
// Zyklen (defensive Schranke 64 Ebenen — niemand verschachtelt 50 Ebenen, vgl.
// `10 Wolke.md` 10.5).
function findTopCloudFolder(folderId, ownerId) {
  let current = findCloudFolder(folderId, ownerId);
  if (!current) return null;
  let safety = 64;
  while (current.parent_folder_id && safety-- > 0) {
    const parent = findCloudFolder(current.parent_folder_id, ownerId);
    if (!parent) break;
    current = parent;
  }
  return current;
}

// Storage-Adapter für einen Ordner — folgt der Top-Ordner-Bindung. Seit Sub b
// (Aufgabe 1224b) gibt es eine geordnete Provider-Chain pro Top-Ordner — diese
// Funktion liefert den **ersten** Adapter zurück (für Lese-Pfade von Dateien
// mit unbekanntem Provider oder Lösch-Pfade ohne Datei-Bezug). Für Uploads
// und Down-Loads mit bekanntem Provider nutzt der Caller direkt
// `resolveCloudFolderAdapterByProvider`.
function resolveUserCloudAdapter(folderId, ownerId) {
  const top = findTopCloudFolder(folderId, ownerId);
  if (!top) return null;
  const chain = resolveCloudFolderAdapterChain(db, 'user', top.id);
  return chain[0]?.adapter || defaultAdapter;
}

// Vollständige Chain für einen Top-Ordner (Schreib-Pfad probiert in Reihenfolge).
function resolveUserCloudChain(folderId, ownerId) {
  const top = findTopCloudFolder(folderId, ownerId);
  if (!top) return null;
  return resolveCloudFolderAdapterChain(db, 'user', top.id);
}

// Adapter für einen konkreten Provider in der Chain eines Top-Ordners. Wird
// von Download-Pfaden benutzt — die Datei kennt ihren Provider aus den
// Metadaten, der Adapter wird direkt aufgelöst, kein Suchen über die ganze
// Chain. Wenn der Provider nicht (mehr) in der Chain ist, liefert die
// Funktion trotzdem einen passenden Adapter zurück (Falls jemand die Chain
// nach dem Upload ändert) — der Storage-Pfad existiert ja unabhängig davon
// solange die Datei dort liegt.
function resolveCloudFolderAdapterByProvider(folderId, ownerId, provider) {
  const top = findTopCloudFolder(folderId, ownerId);
  if (!top) return null;
  const chain = resolveCloudFolderAdapterChain(db, 'user', top.id);
  const hit = chain.find((c) => c.provider === provider);
  if (hit) return hit.adapter;
  // Provider war einmal in der Chain, ist es nicht mehr — Adapter trotzdem
  // bauen, damit der Download funktioniert. Config aus der Chain oder leer.
  return createStorageAdapter(provider, {});
}

// Kaskadierende Löschung: Ordner-Subtree (inkl. Dateien) sammeln, dann von
// unten nach oben aus Storage und DB entfernen. BFS über parent_folder_id.
async function collectCloudFolderSubtree(rootFolderId, ownerId) {
  const folders = [];
  const files = [];
  const queue = [String(rootFolderId)];
  let safety = 10_000;
  while (queue.length && safety-- > 0) {
    const id = queue.shift();
    const folder = findCloudFolder(id, ownerId);
    if (!folder) continue;
    folders.push(folder);
    const childFolderRows = db.exec(
      `SELECT id FROM user_cloud_folders WHERE owner_aregoland_id = ? AND parent_folder_id = ?`,
      [String(ownerId), String(id)],
    );
    if (childFolderRows.length) {
      for (const [childId] of childFolderRows[0].values) queue.push(String(childId));
    }
    const fileRows = db.exec(
      `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
         FROM user_cloud_files WHERE owner_aregoland_id = ? AND folder_id = ?`,
      [String(ownerId), String(id)],
    );
    if (fileRows.length) {
      for (const row of fileRows[0].values) files.push(cloudFileRowToPublic(row));
    }
  }
  return { folders, files };
}

// ── Aufgabe 1222d: Haus-Wolke Helpers ────────────────────────────────────────
// Parallel zu den user_cloud-Helfern weiter oben. Filter geht hier strikt
// nach `owner_space_id` statt `owner_aregoland_id`. Die Identitäts-Auth des
// Aufrufers (`x-aregoland-id`-Header + Signatur) bleibt gleich; die
// Rollen-/Mitgliederprüfung läuft client-seitig in `SpacesScreen.tsx`,
// weil der Server kein space-membership-Roster führt (Card 6.73/6.74).
function generateSpaceCloudFolderId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `scfolder-${Buffer.from(bytes).toString('base64url')}`;
}
function generateSpaceCloudFileId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `scfile-${Buffer.from(bytes).toString('base64url')}`;
}
function generateSpaceCloudStorageKey(spaceId, fileId) {
  return `space-cloud/${String(spaceId)}/${String(fileId)}`;
}

function spaceCloudFolderRowToPublic(row) {
  const [id, spaceId, parentId, name, createdBy, createdAt, updatedAt] = row;
  return {
    id: String(id),
    owner_space_id: String(spaceId),
    parent_folder_id: parentId === null || parentId === undefined ? null : String(parentId),
    name: String(name),
    created_by_aregoland_id: String(createdBy),
    created_at: String(createdAt),
    updated_at: String(updatedAt),
  };
}
function spaceCloudFileRowToPublic(row) {
  const [
    id, spaceId, folderId, name, mime, size, provider, key, createdBy, createdAt, mlsEpoch,
    deletableAfter, recipientId, recipientUserFileId, recipientReceivedAt,
    deletedAt,
    retentionMode, retentionValue,
  ] = row;
  return {
    id: String(id),
    owner_space_id: String(spaceId),
    folder_id: String(folderId),
    name: String(name),
    mime_type: String(mime),
    size_bytes: Number(size) || 0,
    storage_provider: String(provider),
    storage_key: String(key),
    created_by_aregoland_id: String(createdBy),
    created_at: String(createdAt),
    mls_epoch: mlsEpoch === null || mlsEpoch === undefined ? null : Number(mlsEpoch),
    // 1226b: Lösch-Kennzeichen.
    deletable_after: deletableAfter === null || deletableAfter === undefined || deletableAfter === ''
      ? null : String(deletableAfter),
    // 1226b: Cross-Owner-Audit. Wenn recipient_aregoland_id gesetzt ist,
    // wurde eine PWCv1-Kopie an genau diesen Patient ausgeliefert.
    // recipient_user_file_id ist die zugehörige user_cloud_files.id;
    // bei kaskadierender Löschung räumt der Server beide Reihen auf.
    recipient_aregoland_id: recipientId === null || recipientId === undefined || recipientId === ''
      ? null : String(recipientId),
    recipient_user_file_id: recipientUserFileId === null || recipientUserFileId === undefined || recipientUserFileId === ''
      ? null : String(recipientUserFileId),
    recipient_received_at: recipientReceivedAt === null || recipientReceivedAt === undefined || recipientReceivedAt === ''
      ? null : String(recipientReceivedAt),
    // 1242: Soft-Delete-Marker. NULL = aktive Datei, ISO-Timestamp = im Papierkorb.
    deleted_at: deletedAt === null || deletedAt === undefined || deletedAt === ''
      ? null : String(deletedAt),
    // 1243: Per-Datei-Retention-Override. NULL = Default aus space_cloud_settings.
    retention_mode: retentionMode === null || retentionMode === undefined || retentionMode === ''
      ? null : String(retentionMode),
    retention_value: retentionValue === null || retentionValue === undefined
      ? null : Number(retentionValue),
  };
}

// Kanonische Spalten-Liste für SELECTs auf space_cloud_files. Wie bei
// USER_CLOUD_FILE_COLUMNS — Single-Source-of-Truth für die Spalten-Folge.
const SPACE_CLOUD_FILE_COLUMNS = `
  id, owner_space_id, folder_id, name, mime_type, size_bytes,
  storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch,
  deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at,
  deleted_at,
  retention_mode, retention_value
`;

// Ordner zu (folderId, spaceId) — null bei Mismatch.
function findSpaceCloudFolder(folderId, spaceId) {
  if (!folderId) return null;
  const rows = db.exec(
    `SELECT id, owner_space_id, parent_folder_id, name, created_by_aregoland_id, created_at, updated_at
       FROM space_cloud_folders WHERE id = ?`,
    [String(folderId)],
  );
  if (!rows.length || !rows[0].values.length) return null;
  const folder = spaceCloudFolderRowToPublic(rows[0].values[0]);
  if (spaceId && folder.owner_space_id !== String(spaceId)) return null;
  return folder;
}

// Storage-Adapter für die Haus-Wolke. Phase 1 nutzte ausschließlich die
// Haus-Binding aus Card 6.73 Sub e (`space_storage_providers`). Seit Sub b
// (Aufgabe 1224b) gibt es zusätzlich eine geordnete Provider-Chain pro Top-
// Ordner (`space_cloud_folder_providers`); diese Funktion liefert den ersten
// Adapter der Chain bzw. fällt auf das Haus-Binding bzw. den Default zurück.
// Erwartet eine optionale `folderId` für Per-Top-Ordner-Auflösung; ohne fällt
// die Funktion direkt auf das Haus-Binding.
function resolveSpaceCloudAdapter(spaceId, folderId = null) {
  if (!spaceId) return null;
  try {
    if (folderId) {
      const chain = resolveCloudFolderAdapterChain(db, 'space', String(folderId), { spaceId: String(spaceId) });
      return chain[0]?.adapter || defaultAdapter;
    }
    return resolveSpaceAdapter(db, String(spaceId), '');
  } catch {
    return defaultAdapter;
  }
}

function resolveSpaceCloudChain(spaceId, folderId) {
  if (!spaceId || !folderId) return null;
  return resolveCloudFolderAdapterChain(db, 'space', String(folderId), { spaceId: String(spaceId) });
}

function resolveSpaceCloudAdapterByProvider(spaceId, folderId, provider) {
  if (!spaceId || !provider) return null;
  const chain = resolveCloudFolderAdapterChain(db, 'space', String(folderId || ''), { spaceId: String(spaceId) });
  const hit = chain.find((c) => c.provider === provider);
  if (hit) return hit.adapter;
  return createStorageAdapter(provider, {});
}

// Top-Ordner-Auflösung für die Haus-Wolke (parent_folder_id null = Top).
function findTopSpaceCloudFolder(folderId, spaceId) {
  let current = findSpaceCloudFolder(folderId, spaceId);
  if (!current) return null;
  let safety = 64;
  while (current.parent_folder_id && safety-- > 0) {
    const parent = findSpaceCloudFolder(current.parent_folder_id, spaceId);
    if (!parent) break;
    current = parent;
  }
  return current;
}

// Subtree sammeln für kaskadierende Löschung. BFS, gleiches Pattern wie
// user-cloud.
async function collectSpaceCloudFolderSubtree(rootFolderId, spaceId) {
  const folders = [];
  const files = [];
  const queue = [String(rootFolderId)];
  let safety = 10_000;
  while (queue.length && safety-- > 0) {
    const id = queue.shift();
    const folder = findSpaceCloudFolder(id, spaceId);
    if (!folder) continue;
    folders.push(folder);
    const childFolderRows = db.exec(
      `SELECT id FROM space_cloud_folders WHERE owner_space_id = ? AND parent_folder_id = ?`,
      [String(spaceId), String(id)],
    );
    if (childFolderRows.length) {
      for (const [childId] of childFolderRows[0].values) queue.push(String(childId));
    }
    const fileRows = db.exec(
      `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
         FROM space_cloud_files WHERE owner_space_id = ? AND folder_id = ?`,
      [String(spaceId), String(id)],
    );
    if (fileRows.length) {
      for (const row of fileRows[0].values) files.push(spaceCloudFileRowToPublic(row));
    }
  }
  return { folders, files };
}

// Verwaiste Wolke-Einträge entfernen — Nutzer wurde gelöscht (siehe
// deleteAccountForUser). Storage-Objekte räumt der Account-Delete-Flow auf;
// hier nur DB-Reste. Idempotent, läuft im stündlichen Maintenance-Tick.
function cleanupOrphanCloudEntries() {
  if (!db) return 0;
  try {
    db.run(`
      DELETE FROM user_cloud_files
       WHERE owner_aregoland_id NOT IN (SELECT aregoland_id FROM user_auth)
    `);
    db.run(`
      DELETE FROM user_cloud_folders
       WHERE owner_aregoland_id NOT IN (SELECT aregoland_id FROM user_auth)
    `);
    // Aufgabe 1226a: Replica-Reste die zu nicht mehr existierenden Dateien gehören.
    db.run(`
      DELETE FROM user_cloud_file_replicas
       WHERE file_id NOT IN (SELECT id FROM user_cloud_files)
    `);
    // 1243: Versions-Reste zu nicht mehr existierenden Dateien.
    db.run(`
      DELETE FROM user_cloud_file_versions
       WHERE file_id NOT IN (SELECT id FROM user_cloud_files)
    `);
    db.run(`
      DELETE FROM space_cloud_file_versions
       WHERE file_id NOT IN (SELECT id FROM space_cloud_files)
    `);
    // 1253a: Tag-Reste zu nicht mehr existierenden Dateien.
    db.run(`
      DELETE FROM user_cloud_file_tags
       WHERE file_id NOT IN (SELECT id FROM user_cloud_files)
    `);
    db.run(`
      DELETE FROM space_cloud_file_tags
       WHERE file_id NOT IN (SELECT id FROM space_cloud_files)
    `);
    // 1243: Settings-Reste zu gelöschten Accounts/Spaces.
    db.run(`
      DELETE FROM user_cloud_settings
       WHERE owner_aregoland_id NOT IN (SELECT aregoland_id FROM user_auth)
    `);
    return 1;
  } catch (err) {
    console.error('[Cloud-1222b] Cleanup-Tick fehlgeschlagen:', err.message);
    return 0;
  }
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
// den dieser Bann gegen Zweit-Profile braucht. findEudiHashForAregolandId
// filtert is_separated=0 und ist hier deshalb FALSCH.

function spaceBanRowToPublic(row) {
  // Bewusst OHNE eudi_hash — das Haus/UI sieht den Hash niemals. Server-interne
  // Aufrufer können direkt auf row[3] zugreifen, wenn sie ihn brauchen.
  return {
    id: row[0],
    space_id: row[1],
    aregoland_id: row[2],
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
    ? `SELECT id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? ORDER BY set_at DESC`
    : `SELECT id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? AND status = 'active' ORDER BY set_at DESC`;
  const res = db.exec(sql, [spaceId]);
  if (!res.length) return [];
  return res[0].values.map(spaceBanRowToPublic);
}

// Aktive Banns für eine Aregoland-ID — sowohl direkt als auch über EUDI-Hash
// gespiegelt. Nutzt der Betroffene für seine „Aktive Sperren"-Sektion.
function listSpaceBansForUser(aregolandId) {
  if (!db || !aregolandId) return [];
  const collected = new Map();
  try {
    const direct = db.exec(
      `SELECT id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE aregoland_id = ? AND status = 'active'`,
      [aregolandId]
    );
    if (direct.length) for (const r of direct[0].values) collected.set(r[0], r);
  } catch {}
  const eudiHash = findEudiHashForCleanup(aregolandId);
  if (eudiHash) {
    try {
      const viaHash = db.exec(
        `SELECT id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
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
function findActiveSpaceBan(spaceId, aregolandId) {
  if (!db || !spaceId || !aregolandId) return null;
  try {
    const direct = db.exec(
      `SELECT id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? AND aregoland_id = ? AND status = 'active' LIMIT 1`,
      [spaceId, aregolandId]
    );
    if (direct.length && direct[0].values.length) return spaceBanRowToPublic(direct[0].values[0]);
  } catch {}
  const eudiHash = findEudiHashForCleanup(aregolandId);
  if (!eudiHash) return null;
  try {
    const viaHash = db.exec(
      `SELECT id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status, revoked_at, revoked_by
       FROM aregoland_space_bans WHERE space_id = ? AND eudi_hash = ? AND status = 'active' LIMIT 1`,
      [spaceId, eudiHash]
    );
    if (viaHash.length && viaHash[0].values.length) return spaceBanRowToPublic(viaHash[0].values[0]);
  } catch {}
  return null;
}

// Cronjob: täglich inaktive Spaces löschen (älter als 30 Tage) + abgelaufene Directory-Einträge (3 Tage)
function runMaintenanceTick() {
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
  // FSK: Spaces mit Heartbeat > 30 Tage entziehen
  const fskCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM fsk_approved_spaces WHERE letzter_heartbeat < ?`, [fskCutoff]);
  // FSK: abgelaufene, nicht eingelöste Codes entfernen
  db.run(`DELETE FROM fsk_approved_spaces WHERE code_eingeloest = 0 AND code_gueltig_bis < ?`, [now]);
  // Auto-Cleanup 14d/180d/365d (Aufgabe 1212, abgelöst 1137c): Inaktivitäts-Fristen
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
  // Aufgabe 1217a: Abgelaufene/verbrauchte Pairing-Tokens entfernen (24h-Retention).
  try { cleanupExpiredPairingTokens(); } catch (err) {
    console.error('[Node-1217a] Tick-Aufruf fehlgeschlagen:', err.message);
  }
  // Aufgabe 1222b: Verwaiste Nutzer-Wolke-Einträge (Owner aus user_auth entfernt).
  try { cleanupOrphanCloudEntries(); } catch (err) {
    console.error('[Cloud-1222b] Tick-Aufruf fehlgeschlagen:', err.message);
  }
  // Audit-Log: Einträge älter als 90 Tage automatisch löschen
  const auditCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM guardian_audit_log WHERE zeitstempel < ?`, [auditCutoff]);
  // Settings-Sync: Einträge älter als 30 Tage löschen (TTL)
  const syncCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM guardian_settings_sync WHERE erstellt_am < ?`, [syncCutoff]);
  // Pending child_profile_sync: Einträge älter als 48h löschen (TTL)
  const childSyncCutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  db.run(`DELETE FROM pending_child_sync WHERE created_at < ?`, [childSyncCutoff]);
  // Anruf-Erlaubnis-Scheine im Zustellpuffer: älter als 14 Tage löschen (84a, TTL).
  // Holt der Kontakt den Schein nie ab, erneuert ihn das Verwalter-Gerät ohnehin.
  db.run(`DELETE FROM pending_call_permits WHERE created_at < ?`, [Date.now() - 14 * 24 * 60 * 60 * 1000]);
  // Push-Tokens: älter als 90 Tage löschen (ARE-345)
  const pushCutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  db.run(`DELETE FROM push_tokens WHERE updated_at < ?`, [pushCutoff]);
  // Pre-Key Bundles: älter als 30 Tage ohne Update löschen (ARE-341)
  const preKeyCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  db.run(`DELETE FROM pre_key_bundles WHERE updated_at < ?`, [preKeyCutoff]);
  // MLS-KeyPackages: älter als 30 Tage ohne Update löschen (Aufgabe 1216)
  db.run(`DELETE FROM mls_key_packages WHERE updated_at < ?`, [preKeyCutoff]);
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
  db.run(`DELETE FROM deleted_aregoland_ids WHERE deleted_at < ?`, [tombstoneCutoff]);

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

// ── In-Memory Stores ──────────────────────────────────────────────────────────
const codes        = new Map(); // code → { payload, expires }
const rooms        = new Map(); // roomId → Set<WebSocket>
const inboxPending = new Map(); // 'inbox:<aregolandId>' → [{ text, expires }]

// Rate-Limiting für Support-Chat: max 5 Nachrichten pro 10 Sekunden pro Arego-ID
const supportRateLimit = new Map(); // aregolandId → [timestamp, timestamp, ...]

// Primäre Support-Bremse pro Client-IP (Audit 188b): die mitgeschickte
// aregoland_id ist frei wählbar und damit als alleiniger Schlüssel wertlos —
// wer pro Anfrage eine neue Zufalls-ID schickt, umgeht supportRateLimit komplett
// und die Map wächst dabei unbegrenzt. Die IP lässt sich nicht pro Request
// rotieren, begrenzt die Forgejo-Issue-Flut und hält die Map klein.
const supportIpRateLimit = new Map(); // client-IP → [timestamp, ...]

// Rate-Limiting für URL-Antrag (1178a): max 10 Anträge pro Tag pro Arego-ID
const urlRequestRateLimit = new Map(); // aregolandId → [timestamp, ...]

// Pro-IP-Bremse für URL-Anträge (241b): gruender_id im Body ist — wie die
// aregoland_id beim Support — frei wählbar und als alleiniger Schlüssel
// umgehbar. Wer sie pro Anfrage rotiert, hebelt das Tages-Limit aus und könnte
// beliebig viele Slugs belegen und Forgejo-Issues erzeugen. Die IP deckelt
// diese Flut (analog supportIpRateLimit, Audit 188b).
const urlRequestIpRateLimit = new Map(); // client-IP → [timestamp, ...]

// Rate-Limiting für Verwalter-Einstellungen: 20/h pro Verwalter, 5/h pro Kategorie
const guardianRateLimit = new Map(); // guardianId → { total: [ts], categories: { cat: [ts] } }

// Rate-Limiting für Pre-Key Uploads: max 10/min pro Arego-ID (ARE-341)
const preKeyRateLimit = new Map(); // aregolandId → [timestamp, ...]

// Schutz für GET /prekeys/:id gegen OTP-Pool-Leerräumen (Audit 134/135 B1, Aufgabe 312a).
// Zwei Bremsen ohne Client-Umbau:
//  - Pro-Opfer: bei zu vielen Bundle-Abrufen je Ziel-ID werden keine One-Time-Pre-Keys
//    mehr herausgegeben (nur noch der langlebige signed_pre_key), damit der Pool nicht
//    leergeräumt werden kann.
//  - Pro-IP: zu viele Abrufe von einer Quelle in kurzer Zeit → 429.
const preKeyGetVictimLimit = new Map(); // aregolandId (Ziel) → [timestamp, ...]
const preKeyGetIpLimit = new Map();     // client-IP → [timestamp, ...]

// Aufgabe 155d: Bremse für POST /spaces/:id/subscribe gegen unbegrenztes Anwachsen
// von calendar_subscriptions (verwaiste Token, milder DoS-Punkt). Pro-IP, da der
// Server die Identität bewusst nicht kennt. Max 20 neue Abos pro Minute pro Quelle.
const subscribeIpLimit = new Map();     // client-IP → [timestamp, ...]

// Rate-Limiting für MLS-KeyPackage-Uploads (Aufgabe 1216): max 10/min pro Arego-ID
const mlsKeyPackageRateLimit = new Map(); // aregolandId → [timestamp, ...]

// Rate-Limiting für Push-Wakeup: max 5/min pro Arego-ID (ARE-345)
const pushWakeupRateLimit = new Map(); // aregolandId → [timestamp, ...]

// Rate-Limiting für Anruf-Push: max 5/min pro Arego-ID (84a)
const pushCallRateLimit = new Map(); // aregolandId → [timestamp, ...]

// Rate-Limiting für is_child-Bulk-Lookup: max 30/min pro Arego-ID (Aufgabe 298)
const isChildLookupRateLimit = new Map(); // aregolandId → [timestamp, ...]

// Rate-Limiting für Sym-Pairing/Sym-Removal: max 10/min pro Sender-ID (Aufgabe 306)
const symPairingRateLimit = new Map(); // senderId → [timestamp, ...]
const symRemovalRateLimit = new Map(); // senderId → [timestamp, ...]
// Rate-Limiting für Kontakt-Anfragen: max 10/min pro Sender-ID (Aufgabe 343a)
const contactRequestRateLimit = new Map(); // senderId → [timestamp, ...]

// Presence — nur RAM, kein Disk, kein Verlauf
const onlineUsers      = new Map(); // aregolandId → Set<WebSocket>
const presenceWatchers = new Map(); // aregolandId → Set<WebSocket>  (wer beobachtet diesen User?)
const hiddenPresenceUsers = new Set(); // aregolandIds die ihren Status verbergen

// Authentifizierte Sessions — WebSocket-basiert, kein HTTP-Header nötig
const wsSessions       = new Map(); // WebSocket → { aregoland_id, fsk_stufe }
const sessionsByAregolandId = new Map(); // aregolandId → { aregoland_id, fsk_stufe }

// Aufgabe 1217 Sub b: Knoten-Sessions — eigene Identitäts-Schicht ohne
// aregoland_id. Eine WS-Verbindung ist entweder eine User-Session ODER eine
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
const wsHelperSessions     = new Map(); // WebSocket → { aregoland_id, space_ids: Set<string> }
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
  const result = [];
  for (const ws of sockets) {
    if (ws.readyState !== 1) continue;
    const session = wsNodeSessions.get(ws);
    if (!session) continue;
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

// Beim Knoten-Connect: gepufferte `space-chat:<spaceId>:*` und
// `space-meta:<spaceId>`-Einträge aus `inboxPending` nachreichen, gefiltert
// nach scoped_rooms. NICHT löschen — andere offline Peers könnten die
// Einträge ebenfalls brauchen; Idempotenz auf Daemon-Seite über `msg.id`
// (Card 6.24/6.27).
function replayPendingToNode(ws, spaceId, scopedRooms) {
  const isHausWeit = !Array.isArray(scopedRooms) || scopedRooms.length === 0;
  const now = Date.now();
  for (const [pendingRoomId, items] of inboxPending) {
    if (!pendingRoomId.startsWith('space-chat:') && !pendingRoomId.startsWith('space-meta:')) continue;
    let pSpaceId = null;
    let pChannelId = null;
    if (pendingRoomId.startsWith('space-chat:')) {
      const parts = pendingRoomId.slice('space-chat:'.length).split(':');
      pSpaceId = parts[0];
      pChannelId = parts[1] || null;
    } else {
      pSpaceId = pendingRoomId.slice('space-meta:'.length);
    }
    if (pSpaceId !== spaceId) continue;
    if (!isHausWeit) {
      const match = scopedRooms.includes(pendingRoomId)
        || (pChannelId && scopedRooms.includes(pChannelId));
      if (!match) continue;
    }
    for (const { text, expires } of items) {
      if (expires > now && ws.readyState === 1) {
        try { ws.send(text); } catch {}
      }
    }
  }
}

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

// Beim Helfer-Sub: gepufferte `space-chat:`/`space-meta:`-Einträge des Hauses
// aus `inboxPending` nachreichen — der frisch verbundene Helfer übernimmt den
// Replay-Puffer (analog replayPendingToNode, aber immer haus-weit).
function replayPendingToHelper(ws, spaceId) {
  if (!spaceId) return;
  const now = Date.now();
  for (const [pendingRoomId, items] of inboxPending) {
    let pSpaceId = null;
    if (pendingRoomId.startsWith('space-chat:')) {
      pSpaceId = pendingRoomId.slice('space-chat:'.length).split(':')[0];
    } else if (pendingRoomId.startsWith('space-meta:')) {
      pSpaceId = pendingRoomId.slice('space-meta:'.length);
    } else {
      continue;
    }
    if (pSpaceId !== spaceId) continue;
    for (const { text, expires } of items) {
      if (expires > now && ws.readyState === 1) {
        try { ws.send(text); } catch {}
      }
    }
  }
}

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
// spaceId → { participants: Map<aregolandId, WebSocket>, moderatorId, startTime }
const spaceCalls = new Map();

// Aufgabe 25: harter Mesh-Cap pro Space-Call. Aregoland-Linie ist Mesh-only
// (kein SFU, kein zentraler Relay für Bild/Ton), die Qualität rauscht ab 8-10
// Teilnehmern. Lieber ein ehrliches Limit setzen als „funktioniert irgendwie".
// Globales Limit für alle Konten — Kinderschutz-Caps aus user_auth bleiben
// zusätzlich aktiv und können kleiner sein, aber nie größer als hier.
const MAX_SPACE_CALL_PARTICIPANTS = 8;

// Abgelaufene Einträge jede Minute bereinigen
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of codes)        if (v.expires < now) codes.delete(k);
  for (const [k, items] of inboxPending) {
    const fresh = items.filter(i => i.expires > now);
    if (fresh.length === 0) inboxPending.delete(k);
    else                    inboxPending.set(k, fresh);
  }
  // 1227c: abgelaufene Desktop-Queue-Einträge + steckengebliebene Relays
  for (const [owner, items] of desktopRequestQueue) {
    const fresh = items.filter(i => i.expires > now);
    if (fresh.length === 0) desktopRequestQueue.delete(owner);
    else                    desktopRequestQueue.set(owner, fresh);
  }
  for (const [requestId, relay] of desktopRelays) {
    if (relay.expires && relay.expires < now) {
      try { relay.cleanup?.(new Error('relay_timeout')); } catch {}
      desktopRelays.delete(requestId);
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
  for (const [k, stamps] of preKeyRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) preKeyRateLimit.delete(k);
    else                    preKeyRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of mlsKeyPackageRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) mlsKeyPackageRateLimit.delete(k);
    else                    mlsKeyPackageRateLimit.set(k, fresh);
  }
  for (const [k, stamps] of pushWakeupRateLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) pushWakeupRateLimit.delete(k);
    else                    pushWakeupRateLimit.set(k, fresh);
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
  for (const [k, stamps] of preKeyGetVictimLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) preKeyGetVictimLimit.delete(k);
    else                    preKeyGetVictimLimit.set(k, fresh);
  }
  for (const [k, stamps] of preKeyGetIpLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) preKeyGetIpLimit.delete(k);
    else                    preKeyGetIpLimit.set(k, fresh);
  }
  for (const [k, stamps] of subscribeIpLimit) {
    const fresh = stamps.filter(t => t > minuteAgo);
    if (fresh.length === 0) subscribeIpLimit.delete(k);
    else                    subscribeIpLimit.set(k, fresh);
  }
}, 60_000).unref();

// ── Aufgabe 1227c: Aregoland-Desktop WS-Proxy ─────────────────────────────────
// Cross-Device-Pfad zwischen einem anderen Aregoland-Gerät (z. B. Browser auf
// dem Handy) und der Tauri-PC-Wolke (1227a). Andere Geräte fragen via REST
// nach einer Bridge-URL für einen `aregoland-desktop`-Chain-Kandidaten — der
// Server findet die zugehörige Tauri-WS-Session des Eigentümers (über das
// `client_type: 'aregoland-desktop'`-Flag im WS-Auth-Handshake) und mintet
// einen kurzlebigen Relay-Token. Hinter dem Relay-URL pipet der Server die
// Bytes live zwischen HTTP-Request und WS-Frames — Strikte Aregoland-Linie:
// niemals Datei-Bytes in einem persistenten Cache. Wenn beide Endpunkte
// online sind, fließen die Bytes; wenn die Tauri-App offline ist, wird die
// Anfrage (nur Metadaten, keine Bytes) in `desktopRequestQueue` mit 24h-TTL
// gepuffert und bei der nächsten Tauri-Reconnect an die Anfrager-Inbox
// (Card 6.73 Inbox-Relay-Pfad) als `desktop_back_online`-Push zurückgemeldet.
const desktopSessions = new Map(); // aregolandId → Set<WebSocket>
const desktopRequestQueue = new Map(); // aregolandId → Array<{request_id,op,storage_key,mime_type,size_bytes,requester_id,queued_at,expires}>
const desktopRelays = new Map(); // request_id → live relay-state
const DESKTOP_QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
const DESKTOP_RELAY_TTL_MS = 15 * 60 * 1000;
const DESKTOP_CHUNK_SIZE = 64 * 1024; // 64 KiB raw → ~88 KiB base64 pro WS-Frame
const DESKTOP_MAX_QUEUE_PER_OWNER = 50;

function registerDesktopSession(aregolandId, ws) {
  if (!aregolandId) return;
  if (!desktopSessions.has(aregolandId)) desktopSessions.set(aregolandId, new Set());
  desktopSessions.get(aregolandId).add(ws);
  // Beim Reconnect: gepufferte Anfragen an die jeweiligen Anfrager-Inboxen
  // zurückspielen. Tauri selbst muss nichts tun — der Anfrager triggert den
  // Retry, sobald er den `desktop_back_online`-Inbox-Push sieht.
  replayDesktopQueue(aregolandId);
}

function unregisterDesktopSession(aregolandId, ws) {
  if (!aregolandId) return;
  const set = desktopSessions.get(aregolandId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) desktopSessions.delete(aregolandId);
  for (const [requestId, relay] of desktopRelays) {
    if (relay.ws === ws) {
      try { relay.cleanup?.(new Error('tauri_disconnected')); } catch {}
      desktopRelays.delete(requestId);
    }
  }
}

function findDesktopSession(aregolandId) {
  const set = desktopSessions.get(aregolandId);
  if (!set || set.size === 0) return null;
  for (const ws of set) {
    if (ws.readyState === 1) return ws;
  }
  return null;
}

function queueDesktopRequest(owner, entry) {
  const items = desktopRequestQueue.get(owner) ?? [];
  items.push(entry);
  // Cap pro Eigentümer — alte Einträge fallen raus, falls Tauri sehr lange
  // offline ist und der Anfrager hartnäckig retryt.
  desktopRequestQueue.set(owner, items.slice(-DESKTOP_MAX_QUEUE_PER_OWNER));
}

function replayDesktopQueue(owner) {
  const items = desktopRequestQueue.get(owner);
  if (!items || items.length === 0) return;
  const now = Date.now();
  for (const item of items) {
    if (item.expires <= now) continue;
    const notify = JSON.stringify({
      type: 'desktop_back_online',
      owner,
      request_id: item.request_id,
      op: item.op,
      storage_key: item.storage_key,
      mime_type: item.mime_type,
      queued_at: item.queued_at,
    });
    const inboxRoom = `inbox:${item.requester_id}`;
    const requesterRoom = rooms.get(inboxRoom);
    let delivered = false;
    if (requesterRoom) {
      for (const ws of requesterRoom) {
        if (ws.readyState === 1) {
          try { ws.send(notify); delivered = true; } catch {}
        }
      }
    }
    if (!delivered) storePending(inboxRoom, Buffer.from(notify));
  }
  desktopRequestQueue.delete(owner);
}

// 1227c: Bridge-Token aus dem upload-/download-url-Endpoint wieder einlesen.
// Token-Body trägt scope='aregoland-desktop-bridge', op, owner_id, storage_key,
// mime_type, requester_id, exp. HMAC + Ablauf prüfen.
function verifyDesktopBridgeToken(token) {
  const payload = verifyProxyToken(token);
  if (!payload || payload.scope !== 'aregoland-desktop-bridge') return null;
  if (!payload.exp || Date.now() > Number(payload.exp)) return null;
  return payload;
}

// 1227c: Relay-Token (durch /aregoland-desktop/bridge-request gemintet) für
// die Live-Pipe-Endpoints. Eigenes scope, damit ein Bridge-Token nicht direkt
// als Relay-Token wiederverwendbar ist.
function verifyDesktopRelayToken(token) {
  const payload = verifyProxyToken(token);
  if (!payload || payload.scope !== 'aregoland-desktop-relay') return null;
  if (!payload.exp || Date.now() > Number(payload.exp)) return null;
  return payload;
}

// ── Hilfsfunktionen ───────────────────────────────────────────────────────────
function generateCode() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CHARSET[b % CHARSET.length]).join('');
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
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
    console.warn('[bundle-integrity] unknown-commit',
      JSON.stringify({ commit, channel: VERSION_CHANNEL, ip, ua, path: (req.url || '').slice(0, 120) }));
  } catch { /* never break the request */ }
}

function sanitizeId(s) {
  return String(s ?? '').slice(0, 20).replace(/[^a-zA-Z0-9\-]/g, '');
}

function storePending(roomId, raw) {
  const items = inboxPending.get(roomId) ?? [];
  items.push({ text: raw.toString(), expires: Date.now() + 24 * 60 * 60 * 1000 });
  inboxPending.set(roomId, items.slice(-20));
}

// 1263a: Einheitlicher Inbox-Liefer-Pfad. Live an alle Sockets der Ziel-ID →
// sonst Multi-Device-Fallback (verknüpfte Geräte) → sonst 24-h-Puffer
// (inboxPending). Gibt zurück, ob mindestens ein lebendiger Socket beliefert
// wurde — der HTTP-Endpoint nutzt das für die Antwort, Calendar-/Task-Invite-
// und contact_reverse-Pfade in Sub b/c teilen sich dieselbe Funktion.
function deliverToInbox(targetAregolandId, raw) {
  const text = typeof raw === 'string' ? raw : raw.toString();
  let delivered = 0;
  const direct = onlineUsers.get(targetAregolandId);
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
  const fallback = getOnlineLinkedFallbackSockets(targetAregolandId);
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
  storePending(`inbox:${targetAregolandId}`, text);
  return { delivered: false, buffered: true, viaFallback: false };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 8192) reject(new Error('too large')); });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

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

// ── Aufgabe 1224d: Proxy-Token-Helpers ─────────────────────────────────────
//
// Kurze HMAC-signierte Tokens für die WebDAV/SFTP-Upload-/Download-Proxy-
// Endpoints. Token enthält scope, owner, folder_id, file_id, storage_key,
// provider, mime_type?, exp (ms). HMAC-Schlüssel wird aus `CREDENTIAL_KEY`
// für die Token-Domäne abgeleitet — dasselbe Server-Geheimnis, eine
// dedizierte Tag-Domäne ('aregoland-cloud-proxy/v1'), damit Tokens nicht
// gegen Credentials interpretiert werden können.
function proxyTokenSecret() {
  const base = process.env.CREDENTIAL_KEY || `aregoland-dev-${process.env.HOSTNAME || 'local'}`;
  return nodeCreateHash('sha256').update(`aregoland-cloud-proxy/v1|${base}`).digest();
}

function b64url(buf) {
  return buf.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function b64urlDecode(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function mintProxyToken(payload) {
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = createHmac('sha256', proxyTokenSecret()).update(body).digest();
  return `${body}.${b64url(sig)}`;
}

function verifyProxyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = b64urlDecode(token.slice(dot + 1));
  const expected = createHmac('sha256', proxyTokenSecret()).update(body).digest();
  if (sig.length !== expected.length) return null;
  // Konstanter-Zeit-Vergleich
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= sig[i] ^ expected[i];
  if (diff !== 0) return null;
  try {
    return JSON.parse(b64urlDecode(body).toString('utf8'));
  } catch { return null; }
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
async function verifyEcdsaSignature(aregolandId, signature, dataToVerify) {
  const rows = db.exec(`SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [aregolandId]);
  if (!rows.length || !rows[0].values.length || !rows[0].values[0][0]) return false;
  try {
    return await verifyEcdsaSignatureWithJwk(JSON.parse(rows[0].values[0][0]), signature, dataToVerify);
  } catch {
    return false;
  }
}

// Verifiziert eine Signatur gegen einen DIREKT übergebenen Public-Key-JWK statt
// gegen den im Verzeichnis hinterlegten. Nötig für Subjekte, die NIE im
// Verzeichnis stehen (Kinder, 1186d) — dort ersetzt der selbst-zertifizierende
// Aregoland-Hash den Verzeichnis-Anker (siehe deriveAregolandIdFromJwk).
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

// Spiegelbild von deriveAregolandId/deriveAregolandIdFromJwk im Client
// (src/app/auth/crypto.ts): SHA-256 über den rohen (unkomprimierten) EC-Punkt,
// die ersten 12 Bytes (96 Bit, Aufgabe 329a) als AC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX.
// Die Aregoland-ID ist damit ein Fingerabdruck des Public-Keys — wer einen Key
// vorlegt, dessen Fingerabdruck die ID ergibt, beweist Besitz genau dieser
// Identität, ohne Verzeichnis-Eintrag. Liefert immer die VOLLE 12-Byte-Form;
// der Vergleich mit der behaupteten ID läuft über aregolandIdSelfCertifies, das
// auch bestehende 6-Byte-IDs (Präfix derselben Hash-Bytes) akzeptiert.
const AREGOLAND_ID_BYTES = 12;
async function deriveAregolandIdFromJwk(jwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < AREGOLAND_ID_BYTES; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// Aufgabe 329a: Normalisiert eine Aregoland-ID auf reine Hex-Zeichen — ohne
// `AC-`-Präfix und ohne Gruppen-Bindestriche — oder null bei ungültigem Format.
function aregolandIdHex(id) {
  if (typeof id !== 'string') return null;
  const hex = id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
  return hex.length > 0 && /^[0-9A-F]+$/.test(hex) ? hex : null;
}

// Aufgabe 329a: Prüft, ob die vom Client behauptete ID zum vollen 12-Byte-
// Fingerabdruck `derivedFullId` (aus deriveAregolandIdFromJwk) passt. Akzeptiert
// zwei Breiten: die neue 96-Bit-ID (24 Hex, exakte Gleichheit) und eine
// bestehende 48-Bit-ID (12 Hex, Präfix desselben Fingerabdrucks) — so bleiben
// alle vor 329a angelegten kurzen IDs ohne Migration gültig. Andere Längen
// werden abgelehnt, damit niemand mit einer beliebig kurzen ID die nötige
// Trefferbreite künstlich senkt.
function aregolandIdSelfCertifies(derivedFullId, claimedId) {
  const derived = aregolandIdHex(derivedFullId);
  const claimed = aregolandIdHex(claimedId);
  if (!derived || !claimed) return false;
  if (claimed.length !== 12 && claimed.length !== 24) return false;
  return derived.startsWith(claimed);
}

// ── Voll-starker Schlüssel-Anker (Aufgabe 283) ───────────────────────────────
// Liefert den verankerten Public-Key-JWK einer Identität oder null, wenn noch
// kein Anker gesetzt ist (allererster Kontakt).
function getIdentityKeyAnchor(aregolandId) {
  try {
    const rows = db.exec(`SELECT public_key_jwk FROM identity_key_anchors WHERE aregoland_id = ?`, [aregolandId]);
    if (!rows.length || !rows[0].values.length || !rows[0].values[0][0]) return null;
    return JSON.parse(rows[0].values[0][0]);
  } catch {
    return null;
  }
}

// Verankert den Public-Key einer Identität beim ERSTEN authentifizierten Kontakt.
// Erster-gewinnt/unveränderlich: INSERT OR IGNORE — ein bestehender Anker wird
// NIE überschrieben (verhindert späteres Umbiegen einer Identität). Nur nach
// erfolgreichem Eigentümer-Nachweis aufrufen (gültige Signatur + Schlüssel hasht
// zur ID).
function setIdentityKeyAnchorIfAbsent(aregolandId, jwk) {
  if (!aregolandId || !jwk) return;
  try {
    db.run(
      `INSERT OR IGNORE INTO identity_key_anchors (aregoland_id, public_key_jwk, created_at) VALUES (?, ?, ?)`,
      [aregolandId, JSON.stringify(jwk), new Date().toISOString()]
    );
  } catch {}
}

// Voll-Prüfung gegen den Anker. Gibt true zurück, wenn der vorgelegte Schlüssel
// zulässig ist: entweder existiert noch KEIN Anker (Vertrauen-beim-Erstkontakt)
// ODER er gleicht dem verankerten Schlüssel EXAKT (nicht nur über die 48 Bit der
// ID). false = Anker existiert und der vorgelegte Schlüssel weicht ab — also eine
// 48-Bit-Kollisions-Fälschung, die trotz passendem ID-Hash abgewiesen wird.
function keyAllowedByAnchor(aregolandId, jwk) {
  const anchor = getIdentityKeyAnchor(aregolandId);
  if (!anchor) return true;
  return jwkPublicKeyEquals(anchor, jwk);
}

// ── Eigentümer-Nachweis (Aufgabe 306) ────────────────────────────────────────
// Beweist, dass der Anfragende wirklich `claimedId` ist — gleiche Mechanik wie
// /whoami (280) und /is-child/lookup (298). Zwei akzeptierte Pfade:
//   1) Verzeichnis-Schlüssel: die ID steht im user_directory (Erwachsene/Geräte),
//      Signatur via verifyEcdsaSignature geprüft. Kein publicKeyJwk nötig.
//   2) Selbst-zertifizierender Schlüssel: der mitgelieferte publicKeyJwk muss zur
//      claimedId hashen (deriveAregolandIdFromJwk) und — sobald ein Anker existiert
//      — exakt dem verankerten Schlüssel gleichen (gegen 48-Bit-Kollision, 283).
//      Bei Erfolg wird der Anker gesetzt (erster-gewinnt). Deckt IDs ab, die NIE
//      im Verzeichnis stehen, und behandelt WA1-WebAuthn-Signaturen transparent.
// Gibt true zurück, sobald einer der beiden Pfade greift.
async function verifyIdentityOwnership(claimedId, signature, dataToVerify, publicKeyJwk) {
  if (!claimedId || !signature) return false;
  if (await verifyEcdsaSignature(claimedId, signature, dataToVerify)) return true;
  if (!publicKeyJwk) return false;
  try {
    const derived = await deriveAregolandIdFromJwk(publicKeyJwk);
    if (aregolandIdSelfCertifies(derived, claimedId)
      && keyAllowedByAnchor(claimedId, publicKeyJwk)
      && await verifyEcdsaSignatureWithJwk(publicKeyJwk, signature, dataToVerify)) {
      setIdentityKeyAnchorIfAbsent(claimedId, publicKeyJwk);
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
// Mapping eudi_hash → [aregoland_id, …]. Server tritt nur als Routing-Anchor auf,
// kennt keine Inhalte und keine Geräte-Topologie zwischen den verknüpften IDs.
// EUDI-Bestätigung = Client legt eudi_hash bei (kennt = besitzt EUDI Wallet).

function listLinkedIdentities(eudiHash) {
  if (!db || !eudiHash) return [];
  const rows = db.exec(
    `SELECT eil.aregoland_id, eil.is_primary, eil.is_separated, eil.device_name,
            eil.created_at, eil.last_seen_at, eil.attestation, eil.key_material,
            eil.attestation_verified, eil.hardware_security_level,
            eil.cloud_device_mode,
            CASE WHEN amd.aregoland_id IS NULL THEN 0 ELSE 1 END AS is_main_device
     FROM eudi_identity_link eil
     LEFT JOIN aregoland_main_device amd ON amd.aregoland_id = eil.aregoland_id
     WHERE eil.eudi_hash = ?
     ORDER BY eil.is_separated ASC, eil.is_primary DESC, eil.created_at ASC`,
    [eudiHash]
  );
  if (!rows.length || !rows[0].values.length) return [];
  return rows[0].values.map(([id, primary, separated, name, created, lastSeen, attestation, keyMaterial, attestationVerified, hardwareSecurityLevel, cloudDeviceMode, isMainDevice]) => {
    const isMain = !!isMainDevice;
    // Aufgabe 1226a: Default-Resolver — Hauptgerät='storage', Rest='mirror', explizit
    // gesetzter Wert hat Vorrang. Kein NULL nach außen, der Client hat es einfacher.
    const mode = cloudDeviceMode === 'storage' || cloudDeviceMode === 'mirror'
      ? cloudDeviceMode
      : (isMain ? 'storage' : 'mirror');
    return {
      aregoland_id: id,
      is_primary: !!primary,
      is_separated: !!separated,
      device_name: name,
      created_at: created,
      last_seen_at: lastSeen,
      // Sub e Phase 1: Hardware-Attestation. NULL = software-key, sonst = hardware-bound.
      has_attestation: !!attestation,
      // Sub e Phase 2 (1074a): vom Client gemeldetes Schlüssel-Backend.
      key_material: typeof keyMaterial === 'string' && keyMaterial.length > 0 ? keyMaterial : null,
      // Sub e Phase 2 (1074a): Format-only-Validierung der Attestation erfolgreich.
      attestation_verified: !!attestationVerified,
      // Aufgabe 1074b: bei hardware-android — StrongBox/TEE/Software (vom Native-Layer gemeldet).
      hardware_security_level: typeof hardwareSecurityLevel === 'string' && hardwareSecurityLevel.length > 0
        ? hardwareSecurityLevel : null,
      // Aufgabe 1175b: Hauptgerät-Markierung — Träger der Sender-Keys (1175c).
      is_main_device: isMain,
      // Aufgabe 1226a: Wolke-Speicher-Modus pro Gerät (Card 10.12).
      cloud_device_mode: mode,
    };
  });
}

function findEudiHashForAregolandId(aregolandId) {
  if (!db || !aregolandId) return null;
  const rows = db.exec(
    `SELECT eudi_hash FROM eudi_identity_link WHERE aregoland_id = ? AND is_separated = 0 LIMIT 1`,
    [aregolandId]
  );
  if (rows.length && rows[0].values.length) return rows[0].values[0][0];
  return null;
}

/**
 * Aufgabe 36: FSK ist kontoweit, nicht pro Gerät. Liefert die höchste
 * fsk_stufe über alle nicht-abgespaltenen Geräte desselben EUDI-Hashes.
 * Fällt auf die eigene user_auth-Zeile zurück, wenn keine Geräte-Verknüpfung
 * existiert (Single-Device / vor dem ersten /identity/link).
 */
function getAccountFsk(aregolandId) {
  if (!db || !aregolandId) return 0;
  let maxFsk = 0;
  const eudiHash = findEudiHashForAregolandId(aregolandId);
  if (eudiHash) {
    const rows = db.exec(
      `SELECT MAX(ua.fsk_stufe) FROM eudi_identity_link eil
       JOIN user_auth ua ON ua.aregoland_id = eil.aregoland_id
       WHERE eil.eudi_hash = ? AND eil.is_separated = 0`,
      [eudiHash]
    );
    if (rows.length && rows[0].values.length && typeof rows[0].values[0][0] === 'number') {
      maxFsk = rows[0].values[0][0];
    }
  }
  const own = db.exec(`SELECT fsk_stufe FROM user_auth WHERE aregoland_id = ?`, [aregolandId]);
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
 * Das auslösende Gerät (originAregolandId) wird vom Push ausgenommen — es hat den
 * Wert bereits lokal gespeichert.
 */
function propagateFskToAccount(eudiHash, newFsk, originAregolandId) {
  if (!db || !eudiHash || ![6, 12, 16, 18].includes(newFsk)) return;
  const linked = db.exec(
    `SELECT aregoland_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0`,
    [eudiHash]
  );
  if (!linked.length || !linked[0].values.length) return;
  const payload = JSON.stringify({ type: 'account_fsk_synced', fsk_stufe: newFsk });
  for (const row of linked[0].values) {
    const id = row[0];
    db.run(
      `UPDATE user_auth SET fsk_stufe = ? WHERE aregoland_id = ? AND fsk_stufe < ?`,
      [newFsk, id, newFsk]
    );
    if (id === originAregolandId) continue;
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
function getOnlineLinkedFallbackSockets(targetAregolandId) {
  if (!db || !targetAregolandId) return null;
  const eudiHash = findEudiHashForAregolandId(targetAregolandId);
  if (!eudiHash) return null;
  const linked = db.exec(
    `SELECT aregoland_id FROM eudi_identity_link
     WHERE eudi_hash = ? AND is_separated = 0 AND aregoland_id != ?`,
    [eudiHash, targetAregolandId]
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
 * Prüft ob aregoland_id ein NICHT-abgespaltenes verknüpftes Gerät unter
 * eudi_hash ist — Caller-Gate für die cluster-steuernden /identity/* Endpoints
 * (unlink, set-primary, main-device, cloud-device-mode, separate).
 *
 * Aufgabe 322b (Befund Audit 95, 2.7/B1): Ein abgespaltenes Profil (is_separated=1)
 * teilt zwar den EUDI-Hash, ist nach außen aber eine eigenständige Identität und
 * darf den Geräte-Verbund NICHT steuern (siehe 2.7.3/2.7.4). Die Ziel-Checks der
 * Endpoints lehnten separierte Ziele bereits ab; das Caller-Gate ließ einen
 * separierten Aufrufer aber durch, weil hier `is_separated` nicht geprüft wurde.
 * Deshalb gilt nur eine non-separated Zeile als Mitglied.
 */
function isLinkedUnderEudi(eudiHash, aregolandId) {
  if (!db || !eudiHash || !aregolandId) return false;
  const rows = db.exec(
    `SELECT 1 FROM eudi_identity_link
     WHERE eudi_hash = ? AND aregoland_id = ? AND is_separated = 0 LIMIT 1`,
    [eudiHash, aregolandId]
  );
  return rows.length > 0 && rows[0].values.length > 0;
}

function touchIdentityLastSeen(eudiHash, aregolandId) {
  if (!db || !eudiHash || !aregolandId) return;
  db.run(
    `UPDATE eudi_identity_link SET last_seen_at = ? WHERE eudi_hash = ? AND aregoland_id = ?`,
    [new Date().toISOString(), eudiHash, aregolandId]
  );
}

/**
 * Aufgabe 79: Die Verwalter-Beziehung hängt am MENSCHEN (EUDI-Hash), nicht am
 * einzelnen Gerät. Liefert ein Set aller nicht-abgespaltenen Aregoland-IDs
 * desselben EUDI-Hashes wie `aregolandId` — inklusive der ID selbst. Fällt auf
 * {aregolandId} zurück, wenn keine Geräte-Verknüpfung existiert (Single-Device).
 */
function getLinkedAregolandIds(aregolandId) {
  const set = new Set();
  if (!aregolandId) return set;
  set.add(aregolandId);
  if (!db) return set;
  const eudiHash = findEudiHashForAregolandId(aregolandId);
  if (eudiHash) {
    const rows = db.exec(
      `SELECT aregoland_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0`,
      [eudiHash]
    );
    if (rows.length) for (const [id] of rows[0].values) set.add(id);
  }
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
  const linked = getLinkedAregolandIds(requesterId);
  return (v1 != null && linked.has(v1)) || (v2 != null && linked.has(v2));
}

/**
 * Aufgabe 79 (Sub b): Eine Kind-Änderung (Verknüpfung, Profil) an ALLE
 * verknüpften Geräte desselben Verwalter-Menschen pushen, nicht nur an das
 * auslösende Gerät — so sieht das zweite Gerät neue/geänderte Kinder sofort.
 * Online → WebSocket, offline → Inbox (storePending). `excludeId` lässt das
 * auslösende Gerät aus.
 */
function pushToGuardianDevices(guardianAregolandId, payload, excludeId) {
  const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
  for (const id of getLinkedAregolandIds(guardianAregolandId)) {
    if (excludeId && id === excludeId) continue;
    const sockets = onlineUsers.get(id);
    let delivered = false;
    if (sockets) {
      for (const ws of sockets) { if (ws.readyState === 1) { try { ws.send(data); delivered = true; } catch {} } }
    }
    if (!delivered) storePending(`inbox:${id}`, Buffer.from(data));
  }
}

/**
 * Sub f (Aufgabe 1070): Intrusion-Alert.
 * Pusht einen Live-Event an alle gerade-online verknüpften Geräte des Eigentümers,
 * der ein bedrohtes (oder bereits abgewiesenes) Anmelde-Versuch meldet.
 *
 * Privacy: KEINE Persistenz. Nur live-Broadcast. Nach Auslieferung verfällt der
 * Event-Eintrag im Speicher (es gibt keinen Speicher — der Funktionsaufruf endet).
 *
 * @param {string} eudiHash — EUDI-Hash des Eigentümers (zur Empfänger-Auswahl)
 * @param {string} targetAregolandId — die Aregoland-ID, gegen die der Versuch lief
 * @param {object} sourceInfo — { ip, userAgent? } vom Versuchs-Socket
 * @param {string} reason — Detail (z.B. 'public_key_mismatch')
 */
function pushIntrusionAlert(eudiHash, targetAregolandId, sourceInfo, reason) {
  if (!eudiHash) return;
  const linked = db.exec(
    `SELECT aregoland_id FROM eudi_identity_link
     WHERE eudi_hash = ? AND is_separated = 0`,
    [eudiHash]
  );
  if (!linked.length || !linked[0].values.length) return;
  const event = {
    type: 'intrusion_alert',
    target_aregoland_id: targetAregolandId,
    timestamp: new Date().toISOString(),
    reason,
    source: {
      ip: sourceInfo?.ip ?? null,
      user_agent: sourceInfo?.userAgent ?? null,
    },
  };
  const payload = JSON.stringify(event);
  for (const row of linked[0].values) {
    const id = row[0];
    if (id === targetAregolandId) continue; // den Versuch nicht an ihn selbst zurückspiegeln
    const sockets = onlineUsers.get(id);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === 1) {
        try { ws.send(payload); } catch {}
      }
    }
  }
}

/**
 * Aufgabe 1175b: aktuelles Hauptgerät unter einem EUDI-Hash finden.
 * Liefert die aregoland_id, oder null wenn kein Gerät markiert ist.
 */
function getMainDeviceForEudi(eudiHash) {
  if (!db || !eudiHash) return null;
  const rows = db.exec(
    `SELECT amd.aregoland_id
     FROM aregoland_main_device amd
     JOIN eudi_identity_link eil ON eil.aregoland_id = amd.aregoland_id
     WHERE eil.eudi_hash = ? AND eil.is_separated = 0
     LIMIT 1`,
    [eudiHash]
  );
  if (rows.length && rows[0].values.length) return rows[0].values[0][0];
  return null;
}

/**
 * Aufgabe 1175b: aregoland_id als Hauptgerät unter eudiHash setzen.
 * Idempotent — entfernt automatisch jede frühere Hauptgerät-Zeile unter derselben EUDI.
 */
function setMainDeviceForEudi(eudiHash, mainAregolandId, devicePubkey) {
  if (!db || !eudiHash || !mainAregolandId) return;
  // Alle bisherigen Hauptgerät-Markierungen unter diesem EUDI löschen.
  db.run(
    `DELETE FROM aregoland_main_device
     WHERE aregoland_id IN (
       SELECT aregoland_id FROM eudi_identity_link WHERE eudi_hash = ?
     )`,
    [eudiHash]
  );
  db.run(
    `INSERT OR REPLACE INTO aregoland_main_device (aregoland_id, device_pubkey, updated_at)
     VALUES (?, ?, ?)`,
    [mainAregolandId, devicePubkey ?? '', new Date().toISOString()]
  );
}

/**
 * Aufgabe 1175b: Live-Broadcast an alle gerade-online verknüpften (nicht-abgespaltenen)
 * Geräte unter eudiHash, dass sich das Hauptgerät geändert hat. Empfänger aktualisieren
 * lokal ihr `isMainDevice`-Flag und (in 1175c) entscheiden, ob sie Sender Keys neu
 * erzeugen müssen.
 */
function pushMainDeviceChanged(eudiHash, mainAregolandId) {
  if (!eudiHash || !mainAregolandId) return;
  const linked = db.exec(
    `SELECT aregoland_id FROM eudi_identity_link
     WHERE eudi_hash = ? AND is_separated = 0`,
    [eudiHash]
  );
  if (!linked.length || !linked[0].values.length) return;
  const payload = JSON.stringify({
    type: 'main_device_changed',
    main_aregoland_id: mainAregolandId,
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

/**
 * Aufgabe 1226a: Live-Broadcast an alle verknüpften Geräte unter eudiHash, dass
 * sich der Wolke-Speicher-Modus eines Geräts geändert hat. Empfänger spiegeln
 * lokal und entscheiden, ob sie ihren IndexedDB-Cache angreifen müssen
 * (Speicher → Abbild = Cache räumen + Replica-Drop ans Server).
 */
function pushCloudDeviceModeChanged(eudiHash, targetAregolandId, mode) {
  if (!eudiHash || !targetAregolandId) return;
  const linked = db.exec(
    `SELECT aregoland_id FROM eudi_identity_link
     WHERE eudi_hash = ? AND is_separated = 0`,
    [eudiHash]
  );
  if (!linked.length || !linked[0].values.length) return;
  const payload = JSON.stringify({
    type: 'cloud_device_mode_changed',
    target_aregoland_id: targetAregolandId,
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

/**
 * Aufgabe 1226a: Replica-Bookkeeping pro Datei. Schreibt einen Eintrag
 * `cached` oder `dropped` für (file_id, aregoland_id). UPSERT.
 */
function upsertCloudFileReplica(fileId, aregolandId, status) {
  if (!db || !fileId || !aregolandId) return;
  if (status !== 'cached' && status !== 'dropped') return;
  db.run(
    `INSERT INTO user_cloud_file_replicas (file_id, aregoland_id, status, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(file_id, aregoland_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    [fileId, aregolandId, status, new Date().toISOString()]
  );
}

/**
 * Aufgabe 1226a: Replica-Liste pro Datei mit Online-Status pro Gerät.
 * Caller muss schon geprüft haben, dass er Owner der Datei ist.
 */
function listCloudFileReplicas(fileId) {
  if (!db || !fileId) return [];
  const rows = db.exec(
    `SELECT r.aregoland_id, r.status, r.updated_at, eil.device_name
       FROM user_cloud_file_replicas r
  LEFT JOIN eudi_identity_link eil ON eil.aregoland_id = r.aregoland_id
      WHERE r.file_id = ?
   ORDER BY r.updated_at DESC`,
    [fileId]
  );
  if (!rows.length || !rows[0].values.length) return [];
  return rows[0].values.map(([id, status, updatedAt, deviceName]) => {
    const sockets = onlineUsers.get(id);
    return {
      aregoland_id: id,
      status,
      updated_at: updatedAt,
      device_name: deviceName || null,
      online: !!(sockets && sockets.size > 0),
    };
  });
}

/**
 * Aufgabe 1253a: Tag-Hilfsfunktionen für Nutzer- und Haus-Wolke.
 *
 * Tags sind freie, vom Nutzer wählbare Schlagwörter pro Datei. Trim,
 * Max-Länge 64, Unicode erlaubt; leere oder zu lange Strings → null.
 * Tabelle pro Scope: `user_cloud_file_tags` bzw. `space_cloud_file_tags`,
 * Primary-Key (file_id, tag) — Doppelt-Tag ist no-op.
 */
const CLOUD_FILE_TAG_MAX_LENGTH = 64;
function normalizeCloudFileTag(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > CLOUD_FILE_TAG_MAX_LENGTH) return null;
  return trimmed;
}

function cloudFileTagTableFor(scope) {
  return scope === 'space' ? 'space_cloud_file_tags' : 'user_cloud_file_tags';
}

function addCloudFileTagRow(scope, fileId, tag, createdBy) {
  if (!db || !fileId || !tag) return;
  const table = cloudFileTagTableFor(scope);
  db.run(
    `INSERT OR IGNORE INTO ${table} (file_id, tag, created_at, created_by) VALUES (?, ?, ?, ?)`,
    [String(fileId), String(tag), new Date().toISOString(), String(createdBy)],
  );
}

function removeCloudFileTagRow(scope, fileId, tag) {
  if (!db || !fileId || !tag) return;
  const table = cloudFileTagTableFor(scope);
  db.run(`DELETE FROM ${table} WHERE file_id = ? AND tag = ?`, [String(fileId), String(tag)]);
}

function listCloudFileTagsForFile(scope, fileId) {
  if (!db || !fileId) return [];
  const table = cloudFileTagTableFor(scope);
  const rows = db.exec(
    `SELECT tag FROM ${table} WHERE file_id = ? ORDER BY tag`,
    [String(fileId)],
  );
  if (!rows.length || !rows[0].values.length) return [];
  return rows[0].values.map((r) => String(r[0]));
}

function listCloudFileTagsForFiles(scope, fileIds) {
  const map = new Map();
  if (!db || !Array.isArray(fileIds) || !fileIds.length) return map;
  const table = cloudFileTagTableFor(scope);
  const placeholders = fileIds.map(() => '?').join(',');
  const rows = db.exec(
    `SELECT file_id, tag FROM ${table} WHERE file_id IN (${placeholders}) ORDER BY tag`,
    fileIds.map(String),
  );
  if (!rows.length || !rows[0].values.length) return map;
  for (const [fid, tag] of rows[0].values) {
    const id = String(fid);
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(String(tag));
  }
  return map;
}

function attachTagsToCloudFiles(scope, files) {
  if (!Array.isArray(files) || !files.length) return files;
  const tagMap = listCloudFileTagsForFiles(scope, files.map((f) => f.id));
  for (const f of files) {
    f.tags = tagMap.get(f.id) || [];
  }
  return files;
}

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
 */
async function sendFcmWakeup(token) {
  if (!fcmServiceAccount) return;
  const accessToken = await fetchFcmAccessToken();
  if (!accessToken) return;
  const url = `https://fcm.googleapis.com/v1/projects/${fcmServiceAccount.project_id}/messages:send`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token,
        data: { _t: 'wakeup' }, // Leerer Trigger — kein Nachrichteninhalt
        android: { priority: 'HIGH' },
      },
    }),
  });
  if (!resp.ok && resp.status === 401) {
    fcmAccessToken = null; // Token abgelaufen oder revoked — beim nächsten Versuch neu holen
  }
}

/**
 * Sendet einen High-Priority-FCM-Anruf-Push (84a, Variante A — datensparsam).
 * Inhaltsfrei: NUR { _t:'call', room } — KEIN Name, KEIN Foto. Die native Hülle
 * zeigt daraus eine generische „Eingehender Anruf"-Benachrichtigung (84b);
 * Name/Foto erscheinen erst, sobald die App per P2P verbunden ist.
 */
async function sendFcmCall(token, room) {
  if (!fcmServiceAccount) return;
  const accessToken = await fetchFcmAccessToken();
  if (!accessToken) return;
  const url = `https://fcm.googleapis.com/v1/projects/${fcmServiceAccount.project_id}/messages:send`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token,
        data: { _t: 'call', room: String(room) },
        android: { priority: 'HIGH' },
      },
    }),
  });
  if (!resp.ok && resp.status === 401) {
    fcmAccessToken = null;
  }
}

/**
 * Prüft einen Anruf-Erlaubnis-Schein (84a). Der Verwalter signiert beim Freigeben
 * eines Kontakts einen Schein „Kontakt X darf Kind C anklingeln, gültig bis exp".
 * Der Anrufer legt ihn beim Anruf-Push vor; der Server prüft NUR die
 * Verwalter-Unterschrift (Verwalter kennt er via user_auth) — er speichert KEINE
 * Kontaktliste. Widerruf = der Schein läuft ab (kurze Gültigkeit, Erneuerung durch
 * das Verwalter-Gerät), keine serverseitige Sperrliste.
 *
 * @returns true nur wenn: Schein gehört zu genau diesem Anrufer+Kind, der Aussteller
 *          ist ein AKTUELLER Verwalter des Kindes, noch nicht abgelaufen, Signatur gültig.
 */
async function verifyCallPermit(permit, callerId, childId, v1, v2) {
  if (!permit || typeof permit !== 'object') return false;
  const { child, contact, exp, guardian, sig } = permit;
  if (!child || !contact || !exp || !guardian || !sig) return false;
  if (child !== childId || contact !== callerId) return false;
  // Aussteller MUSS aktueller Verwalter des Kindes sein (fängt auch den Fall ab,
  // dass ein früherer Verwalter entfernt wurde — sein alter Schein wird ungültig).
  if (!isGuardianMatch(guardian, v1, v2)) return false;
  const expMs = new Date(exp).getTime();
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;
  const data = `callpermit:v1:${child}:${contact}:${exp}`;
  return await verifyEcdsaSignature(guardian, sig, data);
}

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
  //   * native-version-<INSTANCE_ID>.json ← Hand-gepflegt beim Play-Store-Native-Release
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

  // POST /code
  if (req.method === 'POST' && req.url === '/code') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const { payload } = JSON.parse(body);
        if (typeof payload !== 'string' || payload.length > 4096) {
          res.writeHead(400); res.end(); return;
        }
        const code = generateCode();
        codes.set(code, { payload, expires: Date.now() + 3_600_000 });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code }));
      } catch { res.writeHead(400); res.end(); }
    });
    return;
  }

  // GET /code/:code
  const codeMatch = req.method === 'GET' && req.url?.match(/^\/code\/([A-Z2-9]{6})$/i);
  if (codeMatch) {
    const code = codeMatch[1].toUpperCase();
    const entry = codes.get(code);
    if (!entry || entry.expires < Date.now()) { res.writeHead(404); res.end(); return; }
    codes.delete(code);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ payload: entry.payload }));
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
  // Public-Key aus dem Payload (deriveAregolandIdFromJwk). Plus Rate-Limit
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
      const senderId = share && typeof share.aregolandId === 'string' ? sanitizeId(share.aregolandId) : null;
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

      const envelope = JSON.stringify({ type: 'sym_pairing', payload });
      const result = deliverToInbox(targetId, envelope);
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
      const senderId = share && typeof share.aregolandId === 'string' ? sanitizeId(share.aregolandId) : null;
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

      const envelope = JSON.stringify({ type: 'contact_request', payload });
      const result = deliverToInbox(targetId, envelope);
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
  // B's Liste verliert A symmetrisch. Body: { aregolandId: <senderArego>,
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
      const senderId = sanitizeId(String(parsed.aregolandId ?? ''));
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
        aregolandId: senderId,
        ...(displayName ? { displayName } : {}),
      });
      const result = deliverToInbox(targetId, envelope);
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
  // Server vergibt opaken Token. Speichert nur (token, space_id) — nie token → aregolandId.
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
      const feedRows = db.exec(`SELECT post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule FROM calendar_feed WHERE space_id = ?`, [spaceId]);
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
      const feedRows = db.exec(`SELECT post_id, title, event_date, event_time, event_location, updated_at, event_end_time, description, rrule FROM calendar_feed WHERE space_id = ?`, [spaceId]);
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
      const { space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, signature, timestamp, gruender_public_key_jwk } = data;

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

      // UPSERT: wenn Space existiert → aktualisieren (Heartbeat), sonst → neu anlegen
      db.run(`
        INSERT INTO public_spaces (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(space_id) DO UPDATE SET
          name = excluded.name,
          beschreibung = excluded.beschreibung,
          sprache = excluded.sprache,
          tags = excluded.tags,
          mitgliederzahl = excluded.mitgliederzahl,
          letzte_aktivitaet = excluded.letzte_aktivitaet
      `, [space_id, name.slice(0, 100), (beschreibung ?? '').slice(0, 500), sprache ?? 'de', tagsJson, mitgliederzahl ?? 1, gruender_id, now, now]);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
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
  // POST /spaces/:id/heir-accept body { aregoland_id } → Heir akzeptiert.
  //   Server schwenkt gruender_id in public_spaces + space_subscriptions auf
  //   den neuen Founder, markiert status='heir_accepted', broadcastet.
  // POST /spaces/:id/heir-decline body { aregoland_id } → Heir lehnt ab.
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
      const { aregoland_id, signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id erforderlich' }));
        return;
      }
      // Aufgabe 247b (Audit 6.72): Der Annehmende muss den Besitz der
      // aregoland_id per Signatur nachweisen — sonst kann jeder, der die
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
      const acceptCanonical = `space-heir-accept|${spaceId}|${aregoland_id}|${timestamp}`;
      const acceptJwk = public_key_jwk && typeof public_key_jwk === 'object' ? public_key_jwk : null;
      if (!(await verifyIdentityOwnership(aregoland_id, signature, acceptCanonical, acceptJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const result = acceptHeirOnServer(spaceId, aregoland_id);
      if (!result.ok) {
        res.writeHead(result.error === 'not_found' ? 404 : 409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: result.error }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, space_id: spaceId, new_founder_id: aregoland_id }));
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
      const { aregoland_id, signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id erforderlich' }));
        return;
      }
      // Aufgabe 247b (Audit 6.72): Ablehnen stuft den heir-Index hoch und
      // überspringt damit einen Erben. Ohne Signatur konnte ein Außenstehender
      // per decline-Spam die ganze Erbfolge leeren (Enterben/DoS). Der
      // Ablehnende weist daher den Besitz seiner aregoland_id nach.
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
      const declineCanonical = `space-heir-decline|${spaceId}|${aregoland_id}|${timestamp}`;
      const declineJwk = public_key_jwk && typeof public_key_jwk === 'object' ? public_key_jwk : null;
      if (!(await verifyIdentityOwnership(aregoland_id, signature, declineCanonical, declineJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const result = declineHeirOnServer(spaceId, aregoland_id);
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

      let query = 'SELECT space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich FROM public_spaces WHERE oeffentlich = 1';
      const params = [];

      if (sprache) {
        query += ' AND sprache = ?';
        params.push(sprache);
      }
      if (tag) {
        query += ' AND tags LIKE ?';
        params.push(`%${tag}%`);
      }
      if (search) {
        query += ' AND (name LIKE ? OR beschreibung LIKE ?)';
        params.push(`%${search}%`, `%${search}%`);
      }

      switch (sort) {
        case 'mitglieder': query += ' ORDER BY mitgliederzahl DESC'; break;
        case 'neueste':    query += ' ORDER BY erstellt_am DESC'; break;
        case 'aktivitaet': query += ' ORDER BY letzte_aktivitaet DESC'; break;
        default:           query += ' ORDER BY name COLLATE NOCASE ASC'; break;
      }

      query += ' LIMIT 200';

      const stmt = db.prepare(query);
      if (params.length) stmt.bind(params);

      const spaces = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        spaces.push({
          ...row,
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
      const { user_id, user_name, space_id, gruender_id } = JSON.parse(body);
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
      db.run(`
        INSERT OR IGNORE INTO join_requests (user_id, user_name, space_id, gruender_id, status, erstellt_am)
        VALUES (?, ?, ?, ?, 'pending', ?)
      `, [user_id, (user_name ?? '').slice(0, 100), space_id, gruender_id, now]);

      // Wenn Gründer online → sofort per WebSocket benachrichtigen
      const founderSockets = onlineUsers.get(gruender_id);
      if (founderSockets) {
        const notify = JSON.stringify({ type: 'join_request', user_id, user_name: user_name ?? '', space_id });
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
      const { user_id, space_id, gruender_id, action, space_name, space_template, space_description, gruender_name, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body);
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
      });
      const userSockets = onlineUsers.get(user_id);
      let delivered = false;
      if (userSockets) {
        for (const ws of userSockets) {
          if (ws.readyState === 1) { ws.send(notify); delivered = true; }
        }
      }
      // Offline → in Inbox puffern (24h TTL)
      if (!delivered) {
        const inboxRoom = `inbox:${user_id}`;
        storePending(inboxRoom, notify);
      }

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
      const body = await readBody(req);
      const { target_user_id, payload } = JSON.parse(body);
      if (!target_user_id || !payload) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_user_id und payload erforderlich' }));
        return;
      }

      // Aufgabe 1168 Sub c: gesperrte Räume dürfen keine Sync-Pushes mehr
      // senden — der Empfänger soll den letzten Stand sehen, nicht laufende
      // Updates. Karenz bleibt durch (Banner-Phase = volle Funktion).
      if (payload.space_id) {
        const sub = loadSpaceSubscription(payload.space_id);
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
      const callerId = req.headers['x-aregoland-id'];
      if (callerId && typeof callerId === 'string' && payload.space_id) {
        const ban = findActiveSpaceBan(payload.space_id, callerId);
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

      // Aufgabe 1176: Soft-Block-Enforcement. Wenn ein Sender (x-aregoland-id)
      // für diesen Raum mit scope='space-post' gesperrt ist, wird der Sync
      // abgelehnt. Damit findet die gemeldete Nachricht nicht den Weg zu
      // anderen Mitgliedern. Andere Felder (Settings/Members-Listen) reisen
      // ebenfalls über diesen Endpoint — aber der Aufrufer hat dann ohnehin
      // keine Berechtigung, sie zu setzen; Soft-Block bleibt der Standard-
      // Filter für „darfst hier nichts mehr schreiben".
      if (callerId && typeof callerId === 'string' && payload.space_id) {
        const block = findActiveSoftBlock(callerId, 'space-post', payload.space_id);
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

      // 4.11: is_child-Propagation. Für jedes Member im Payload den FSK-
      // Status nachschlagen — Kinder sind FSK 6/12 (haben mindestens einen
      // Verwalter eingetragen). Nicht-Kinder bekommen das Flag explizit
      // entfernt, damit ein stale Wert aus älteren Senderdaten nicht
      // durchrutscht. Bei Server-Fehlern bleibt das Flag bestehen — der
      // Read-Side-ODER aus 4.10 schützt weiter über die Eltern-Markierung.
      if (Array.isArray(payload.members) && payload.members.length > 0) {
        const memberIds = payload.members
          .map(m => m && typeof m.aregolandId === 'string' ? m.aregolandId : null)
          .filter(Boolean);
        if (memberIds.length > 0) {
          try {
            const placeholders = memberIds.map(() => '?').join(',');
            const rows = db.exec(
              `SELECT aregoland_id, fsk_stufe, guardian_1, guardian_2
               FROM user_auth WHERE aregoland_id IN (${placeholders})`,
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
              if (!m || typeof m.aregolandId !== 'string') return m;
              if (childSet.has(m.aregolandId)) {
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

      const msg = JSON.stringify({ type: 'space_sync', ...payload });

      // Online per WebSocket
      const userSockets = onlineUsers.get(target_user_id);
      let delivered = false;
      if (userSockets) {
        for (const ws of userSockets) {
          if (ws.readyState === 1) { ws.send(msg); delivered = true; }
        }
      }
      // Offline → Inbox puffern (24h TTL)
      if (!delivered) {
        const inboxRoom = `inbox:${target_user_id}`;
        storePending(inboxRoom, msg);
      }

      // Aufgabe 1217 Sub d (Card 6.73): Haus-weite Knoten halten den Voll-
      // Snapshot des Spaces für Replay an offline Mitglieder. Scoped Knoten
      // bekommen den Voll-Sync NICHT — sie würden sonst Mitglieder/Aufgaben
      // sehen, die ihren Räumen nicht zugewiesen sind (Disney-Privacy).
      if (payload && payload.space_id) {
        const hausNodes = getHausWeitNodeSocketsForSpace(payload.space_id);
        for (const nodeWs of hausNodes) {
          try { nodeWs.send(msg); } catch {}
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /is-child/lookup — Bulk-Lookup is_child für Backfill (4.11) ──────
  //
  // Body: { aregolandIds: string[], signature, timestamp }
  // Header: x-aregoland-id (Aufrufer)
  // Antwort: { [aregolandId: string]: boolean }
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { aregolandIds, signature, timestamp } = parsed;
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
      if (!Array.isArray(aregolandIds)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregolandIds erforderlich' }));
        return;
      }
      const cleanIds = aregolandIds
        .filter(id => typeof id === 'string' && id.length > 0)
        .slice(0, 1000); // Sicherheits-Cap gegen riesige Requests
      const result = {};
      for (const id of cleanIds) result[id] = false;
      if (cleanIds.length > 0) {
        const placeholders = cleanIds.map(() => '?').join(',');
        const rows = db.exec(
          `SELECT aregoland_id, fsk_stufe, guardian_1, guardian_2
           FROM user_auth WHERE aregoland_id IN (${placeholders})`,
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { aregoland_id, scope, scope_target, reason, duration_days, set_by, signature, timestamp, set_by_public_key_jwk } = parsed;
      if (!aregoland_id || !scope || !scope_target || !set_by) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id, scope, scope_target, set_by erforderlich' }));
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
      const canonical = `soft-block-set|${callerId}|${aregoland_id}|${scope}|${scope_target}|${timestamp}`;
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
        `INSERT INTO aregoland_soft_blocks (id, aregoland_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
        [id, String(aregoland_id), String(scope), String(scope_target), String(reason ?? ''), String(set_by), now.toISOString(), expiresAt.toISOString()]
      );
      // Online-Empfang: dem Betroffenen Bescheid geben, damit seine UI live
      // den neuen Block anzeigt (und ggf. laufende Aktionen zurückzieht).
      const userSockets = onlineUsers.get(String(aregoland_id));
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
          id, aregoland_id, scope, scope_target,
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

  // GET /soft-blocks?aregoland_id=...&ts=...&sig=...[&caller_pubkey=...]
  // include_inactive=1 fügt expired/revoked hinzu (für Audit/History-Sicht).
  //
  // Auth (240b/B2): vorher offen — JEDER konnte zu jeder ID die Sperren samt
  // frei eingetipptem reason-Text abrufen (Moderations-/Datenleck, live belegt).
  // Jetzt muss sich der Aufrufer ausweisen (x-aregoland-id + Signatur über
  // `soft-blocks-list|<callerId>|<aregolandId>|<ts>`, Skew ±60 s). Die vollen
  // Datensätze (inkl. reason) bekommt NUR der Betroffene selbst
  // (callerId == aregolandId, „Aktive Sperren" in den Einstellungen). Andere
  // ausgewiesene Aufrufer (Founder/Admin im Meldungen-Tab) erhalten nur die
  // Stufen-`suggestion` (Zähler für den Eskalations-Vorschlag) — die UI nutzt
  // für fremde IDs ohnehin ausschließlich `suggestion`, nie die blocks-Liste.
  if (req.method === 'GET' && req.url.startsWith('/soft-blocks')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const aregolandId = url.searchParams.get('aregoland_id');
      if (!aregolandId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id erforderlich' }));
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
      const canonical = `soft-blocks-list|${callerId}|${aregolandId}|${ts}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(sig), canonical, callerPubkey);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const includeInactive = url.searchParams.get('include_inactive') === '1';
      const suggestion = suggestSoftBlockDurationDays(aregolandId);
      // Volle Datensätze nur an den Betroffenen selbst; sonst nur die Zähler.
      const blocks = String(callerId) === String(aregolandId)
        ? listSoftBlocksForUser(aregolandId, { includeInactive })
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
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
        `SELECT aregoland_id, scope, scope_target, status FROM aregoland_soft_blocks WHERE id = ?`,
        [id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [aregolandId, scope, scopeTarget, status] = rows[0].values[0];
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
      const userSockets = onlineUsers.get(String(aregolandId));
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
  // auf (NICHT findEudiHashForAregolandId — siehe Begründung am Aufruf weiter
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
  // bei /space-bans-for-user nur der Betroffene selbst (callerId == aregoland_id).

  if (req.method === 'POST' && req.url === '/space-ban') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const { space_id, aregoland_id, reason, set_by, signature, timestamp, set_by_public_key_jwk } = parsed;
      if (!space_id || !aregoland_id || !set_by) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, aregoland_id, set_by erforderlich' }));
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
      const canonical = `space-ban-set|${callerId}|${space_id}|${aregoland_id}|${timestamp}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(signature), canonical, set_by_public_key_jwk);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Doppel-Bann verhindern — gibt es schon einen aktiven Bann für diese
      // ID in diesem Space, einfach den vorhandenen zurückgeben.
      const existing = findActiveSpaceBan(String(space_id), String(aregoland_id));
      if (existing) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ban: existing, already_active: true }));
        return;
      }
      // findEudiHashForCleanup statt findEudiHashForAregolandId, damit auch
      // abgespaltene Profile (is_separated=1) ihren Hash mitgeben — sonst
      // würde der Bann ein abgespaltenes Zweit-Profil nicht erfassen, was
      // genau der Zweck der Aufgabe verfehlen würde.
      const eudiHash = findEudiHashForCleanup(String(aregoland_id));
      const id = `sban-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO aregoland_space_bans (id, space_id, aregoland_id, eudi_hash, reason, set_by, set_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
        [id, String(space_id), String(aregoland_id), eudiHash ?? null, String(reason ?? ''), String(set_by), now]
      );
      // Push an den Betroffenen — UI kann die „Aktive Sperren"-Sektion
      // live aktualisieren und laufende Aktionen zurückziehen.
      const userSockets = onlineUsers.get(String(aregoland_id));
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
          aregoland_id: String(aregoland_id),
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const aregolandId = url.searchParams.get('aregoland_id');
      if (!aregolandId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id erforderlich' }));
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
      const canonical = `space-bans-for-user|${callerId}|${aregolandId}|${ts}`;
      const sigOk = await verifyIdentityOwnership(String(callerId), String(sig), canonical, callerPubkey);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Volle Bann-Liste (inkl. reason) nur an den Betroffenen selbst — die
      // „Aktive Sperren"-Sektion in den Einstellungen. Sonst leere Liste.
      const bans = String(callerId) === String(aregolandId) ? listSpaceBansForUser(aregolandId) : [];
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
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
        `SELECT space_id, aregoland_id, status FROM aregoland_space_bans WHERE id = ?`,
        [id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [spaceId, aregolandId, status] = rows[0].values[0];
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
      const userSockets = onlineUsers.get(String(aregolandId));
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
  //     `claim|<token>|<space_id>|<aregoland_id>|<ts>`. `claimed_by` muss ==
  //     x-aregoland-id sein. Verhindert, dass jemand mit dem Pairing-Token den
  //     Daemon an einen fremden Space bindet.
  //   * DELETE /space-node/:id: x-aregoland-id-Header + Signatur über
  //     `revoke|<node_id>|<aregoland_id>|<ts>`. `revoked_by` muss == Header.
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
  // ECDSA-Signatur über `claim|<token>|<space_id>|<aregoland_id>|<timestamp>`
  // mit dem User-Identity-Key. Skew ±60 s. Verhindert, dass ein Hausmitglied
  // mit Sicht auf die `space_id` und den Pairing-Token den Daemon an einen
  // fremden Space oder unter fremder Identität bindet (Audit 1218 Befund B).
  if (req.method === 'POST' && req.url === '/space-node/claim') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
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
  // `list-nodes|<space_id>|<aregoland_id>|<timestamp>`, Skew ±60 s, verifiziert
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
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
  // ECDSA-Signatur über `revoke|<node_id>|<aregoland_id>|<timestamp>` mit dem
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
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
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

  // ── GET /space-storage-provider?space_id=...&room_id=... ───────────────
  //
  // Aufgabe 1217e (Card 6.73 Sub e). Liest die Provider-Bindung für ein Haus
  // (room_id leer/nicht gesetzt) oder einen Raum-Override. Wenn nichts
  // konfiguriert ist, gibt der Endpoint den globalen Default zurück, damit
  // die UI eine konsistente Anzeige hat („Aregoland-Hetzner (Standard)").
  if (req.method === 'GET' && req.url.startsWith('/space-storage-provider')) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const spaceId = url.searchParams.get('space_id') || '';
      const roomId = url.searchParams.get('room_id') || '';
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      // Konkreter Eintrag (Raum-Override oder Haus-weit, je nach roomId)
      const specific = db.exec(
        `SELECT provider, config, updated_at, updated_by FROM space_storage_providers WHERE space_id = ? AND room_id = ?`,
        [spaceId, roomId],
      );
      let row = null;
      if (specific.length && specific[0].values.length) {
        const [provider, config, updatedAt, updatedBy] = specific[0].values[0];
        let cfg = {};
        try { cfg = config ? JSON.parse(config) : {}; } catch { cfg = {}; }
        row = { provider: String(provider), config: cfg, updated_at: updatedAt, updated_by: updatedBy, source: 'explicit' };
      }
      // Effektiver Provider (Fallback auf Haus-Eintrag bei Raum-Anfrage, dann Default)
      let effective = row;
      if (!effective && roomId) {
        const houseRow = db.exec(
          `SELECT provider, config, updated_at, updated_by FROM space_storage_providers WHERE space_id = ? AND room_id = ''`,
          [spaceId],
        );
        if (houseRow.length && houseRow[0].values.length) {
          const [provider, config, updatedAt, updatedBy] = houseRow[0].values[0];
          let cfg = {};
          try { cfg = config ? JSON.parse(config) : {}; } catch { cfg = {}; }
          effective = { provider: String(provider), config: cfg, updated_at: updatedAt, updated_by: updatedBy, source: 'space' };
        }
      }
      if (!effective) {
        effective = { provider: DEFAULT_STORAGE_PROVIDER, config: {}, updated_at: null, updated_by: null, source: 'default' };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        space_id: spaceId,
        room_id: roomId,
        binding: row,
        effective,
        known_providers: KNOWN_STORAGE_PROVIDERS,
        accepted_providers: ACCEPTED_STORAGE_PROVIDERS,
        default_provider: DEFAULT_STORAGE_PROVIDER,
      }));
    } catch (err) {
      console.error('[Storage-1217e] GET /space-storage-provider:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── PUT /space-storage-provider ─────────────────────────────────────────
  //
  // Body: { space_id, room_id?, provider, config?, updated_by }. Sub e
  // akzeptiert ausschließlich provider = 'aregoland-hetzner' (siehe
  // ACCEPTED_STORAGE_PROVIDERS in storage.js). Folge-Wellen erweitern.
  // `config` wird für 'aregoland-hetzner' ignoriert (S3-Creds aus Env).
  if (req.method === 'PUT' && req.url === '/space-storage-provider') {
    try {
      const body = await readBody(req);
      const parsed = body ? JSON.parse(body) : {};
      const spaceId = String(parsed.space_id || '');
      const roomId = String(parsed.room_id || '');
      const provider = String(parsed.provider || '');
      const updatedBy = String(parsed.updated_by || '');
      if (!spaceId || !provider || !updatedBy) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, provider, updated_by erforderlich' }));
        return;
      }
      if (!ACCEPTED_STORAGE_PROVIDERS.includes(provider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'provider_not_accepted',
          accepted: ACCEPTED_STORAGE_PROVIDERS,
        }));
        return;
      }
      // Config-Sanitisierung: für 'aregoland-hetzner' immer '{}' speichern.
      const configJson = provider === 'aregoland-hetzner' ? '{}' : JSON.stringify(parsed.config || {});
      const nowIso = new Date().toISOString();
      // sql.js kennt kein ON CONFLICT REPLACE für TEXT-Composite-Keys ohne
      // expliziten UNIQUE-Index — UPSERT via DELETE+INSERT bleibt portabel.
      db.run(
        `DELETE FROM space_storage_providers WHERE space_id = ? AND room_id = ?`,
        [spaceId, roomId],
      );
      db.run(
        `INSERT INTO space_storage_providers (space_id, room_id, provider, config, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [spaceId, roomId, provider, configJson, nowIso, updatedBy],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_id: spaceId,
        room_id: roomId,
        provider,
        updated_at: nowIso,
        updated_by: updatedBy,
      }));
    } catch (err) {
      console.error('[Storage-1217e] PUT /space-storage-provider:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── DELETE /space-storage-provider ──────────────────────────────────────
  //
  // Body: { space_id, room_id?, updated_by }. Entfernt eine Bindung — der
  // betroffene Scope fällt zurück auf den nächsten Wert in der Auflösungs-
  // Reihenfolge (Raum → Haus → Default).
  if (req.method === 'DELETE' && req.url === '/space-storage-provider') {
    try {
      const body = await readBody(req);
      const parsed = body ? JSON.parse(body) : {};
      const spaceId = String(parsed.space_id || '');
      const roomId = String(parsed.room_id || '');
      const updatedBy = String(parsed.updated_by || '');
      if (!spaceId || !updatedBy) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, updated_by erforderlich' }));
        return;
      }
      db.run(
        `DELETE FROM space_storage_providers WHERE space_id = ? AND room_id = ?`,
        [spaceId, roomId],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, space_id: spaceId, room_id: roomId }));
    } catch (err) {
      console.error('[Storage-1217e] DELETE /space-storage-provider:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /user-cloud-provider/oauth/config — gibt zurück, welche externen
  // OAuth-Anbieter serverseitig konfiguriert sind (ONEDRIVE_CLIENT_ID /
  // GDRIVE_CLIENT_ID + jeweiliges Secret im env). Kein Auth nötig — der
  // Endpoint enthüllt nichts Sensibles, nur ob die Knöpfe im UI als
  // „verfügbar" oder „Demnächst" markiert werden sollen (Aufgabe 1375).
  if (req.method === 'GET' && req.url === '/user-cloud-provider/oauth/config') {
    const onedrive = !!(process.env.ONEDRIVE_CLIENT_ID && process.env.ONEDRIVE_CLIENT_SECRET);
    const googleDrive = !!(process.env.GDRIVE_CLIENT_ID && process.env.GDRIVE_CLIENT_SECRET);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      providers: {
        'onedrive': onedrive,
        'google-drive': googleDrive,
      },
    }));
    return;
  }

  // ── Aufgabe 1224c: Provider-Wallet (Nutzer-Accounts pro Anbieter) ───────
  //
  // CRUD + OAuth-Init + Verbindungs-Test für `/user-cloud-provider/*`. Provider-
  // Identifier sind `onedrive`, `google-drive`, `nextcloud`. Credentials liegen
  // verschlüsselt in `user_cloud_provider_accounts.config` (AES-256-GCM mit
  // `CREDENTIAL_KEY` aus env, gleicher Schlüssel wie Sub-d-Chain-Configs).
  // Account-ID wird in der Chain-Config (`{ "account_id": "<uuid>" }`) als
  // Verweis genutzt — der Klartext-Refresh-Token verlässt den Server nie.
  //
  // Auth (alle Setz-Endpoints): `x-aregoland-id`-Header == Owner-Feld, ECDSA-
  // P-256-Signatur über kanonischen String, Skew ±60 s.

  // GET /user-cloud-provider — Liste eigener Accounts. Klartext-Credentials
  // werden nicht zurückgegeben (nur Metadaten + ein boolean `has_credentials`).
  if (req.method === 'GET' && (req.url === '/user-cloud-provider' || req.url.startsWith('/user-cloud-provider?'))) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, provider, label, created_at, updated_at, last_test_at, last_test_ok
           FROM user_cloud_provider_accounts
          WHERE owner_aregoland_id = ?
          ORDER BY created_at ASC`,
        [String(callerId)],
      );
      const accounts = rows.length && rows[0].values.length
        ? rows[0].values.map(([id, provider, label, createdAt, updatedAt, lastTestAt, lastTestOk]) => ({
            id: String(id),
            provider: String(provider),
            label: String(label || ''),
            created_at: String(createdAt),
            updated_at: String(updatedAt),
            last_test_at: String(lastTestAt || ''),
            last_test_ok: Number(lastTestOk) === 1,
          }))
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        owner: String(callerId),
        accounts,
        known_providers: KNOWN_STORAGE_PROVIDERS,
        accepted_providers: ACCEPTED_STORAGE_PROVIDERS,
        account_based_providers: ACCOUNT_BASED_PROVIDERS,
      }));
    } catch (err) {
      console.error('[Cloud-1224c] GET /user-cloud-provider:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /user-cloud-provider — Account anlegen ohne OAuth (NextCloud-Pfad).
  // Body: { owner, provider, label, config: { url, username, password },
  //         signature, timestamp }
  // Canonical: `cloud-provider-create|<owner>|<provider>|<label>|<ts>`
  // (config geht NICHT in den Canonical — sie enthält Creds, die nicht im
  // Signatur-Hash landen sollen; Header-Auth schützt sie).
  if (req.method === 'POST' && req.url === '/user-cloud-provider') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const provider = String(parsed.provider || '');
      const label = String(parsed.label || '').slice(0, 60);
      const config = (parsed.config && typeof parsed.config === 'object') ? parsed.config : {};
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!ACCOUNT_BASED_PROVIDERS.includes(provider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'provider_not_account_based',
          accepted: ACCOUNT_BASED_PROVIDERS,
        }));
        return;
      }
      // OAuth-Pfad (onedrive/google-drive) gibt es einen eigenen Endpoint —
      // direkter POST hier ist nur für NextCloud erlaubt. Sonst wäre der
      // Refresh-Token vom Client lieferbar, was wir nicht wollen.
      if (provider !== 'nextcloud') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'oauth_provider_use_callback_endpoint',
          provider,
        }));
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
      const canonical = `cloud-provider-create|${owner}|${provider}|${label}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // NextCloud-Felder validieren
      if (!config.url || !config.username || !config.password) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'url_username_password_required' }));
        return;
      }
      const accountId = randomUUID();
      const nowIso = new Date().toISOString();
      const cleanCfg = {
        url: String(config.url),
        username: String(config.username),
        password: String(config.password),
      };
      const encrypted = encryptConfigJson(JSON.stringify(cleanCfg));
      db.run(
        `INSERT INTO user_cloud_provider_accounts
           (id, owner_aregoland_id, provider, label, config, created_at, updated_at, last_test_at, last_test_ok)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [accountId, owner, provider, label, encrypted, nowIso, nowIso, ''],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        account: {
          id: accountId,
          provider,
          label,
          created_at: nowIso,
          updated_at: nowIso,
          last_test_at: '',
          last_test_ok: false,
        },
      }));
    } catch (err) {
      console.error('[Cloud-1224c] POST /user-cloud-provider:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-provider/oauth/start — OAuth-Init für OneDrive/Google
  // Drive. Antwort: { state, authorize_url } — Frontend redirected den User
  // dorthin. Provider-OAuth-Server schickt nach Login zu `redirect_uri` mit
  // `?code=...&state=...`. State wird mit 10-Min-TTL in
  // `user_cloud_oauth_states` abgelegt.
  if (req.method === 'POST' && req.url === '/user-cloud-provider/oauth/start') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const provider = String(parsed.provider || '');
      const label = String(parsed.label || '').slice(0, 60);
      const redirectUri = String(parsed.redirect_uri || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (provider !== 'onedrive' && provider !== 'google-drive') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_provider_required' }));
        return;
      }
      if (!redirectUri) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'redirect_uri_required' }));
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
      const canonical = `cloud-provider-oauth-start|${owner}|${provider}|${label}|${redirectUri}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // OAuth-Credentials prüfen — ohne env-Variablen kann der Server keinen
      // Code-Exchange machen und liefert daher 503 zurück.
      const clientId = provider === 'onedrive' ? process.env.ONEDRIVE_CLIENT_ID : process.env.GDRIVE_CLIENT_ID;
      const clientSecret = provider === 'onedrive' ? process.env.ONEDRIVE_CLIENT_SECRET : process.env.GDRIVE_CLIENT_SECRET;
      if (!clientId || !clientSecret) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'oauth_not_configured',
          provider,
          hint: provider === 'onedrive'
            ? 'ONEDRIVE_CLIENT_ID/ONEDRIVE_CLIENT_SECRET im Server-env setzen'
            : 'GDRIVE_CLIENT_ID/GDRIVE_CLIENT_SECRET im Server-env setzen',
        }));
        return;
      }
      // State-Token generieren + speichern (10 Min TTL).
      const state = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
      const expiresAt = Date.now() + 10 * 60 * 1000;
      db.run(
        `INSERT INTO user_cloud_oauth_states (state, owner_aregoland_id, provider, label, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
        [state, owner, provider, label, expiresAt],
      );
      // Authorize-URL pro Provider
      let authorizeUrl = '';
      if (provider === 'onedrive') {
        const base = process.env.MS_OAUTH_BASE || 'https://login.microsoftonline.com/common/oauth2/v2.0';
        const params = new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          response_mode: 'query',
          scope: 'Files.ReadWrite offline_access',
          state,
        });
        authorizeUrl = `${base}/authorize?${params.toString()}`;
      } else {
        const base = process.env.GDRIVE_AUTHORIZE_BASE || 'https://accounts.google.com/o/oauth2/v2/auth';
        const params = new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: 'https://www.googleapis.com/auth/drive.file',
          access_type: 'offline',
          prompt: 'consent',
          state,
        });
        authorizeUrl = `${base}?${params.toString()}`;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state, authorize_url: authorizeUrl }));
    } catch (err) {
      console.error('[Cloud-1224c] POST /user-cloud-provider/oauth/start:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-provider/oauth/callback — Code-Exchange + Account anlegen.
  // Body: { owner, state, code, redirect_uri, signature, timestamp }
  // Canonical: `cloud-provider-oauth-callback|<owner>|<state>|<ts>`
  // (code/redirect_uri sind nicht im Canonical — der Browser hat sie aus dem
  // OAuth-Redirect, die State-Konsumtion authentisiert den Vorgang.)
  if (req.method === 'POST' && req.url === '/user-cloud-provider/oauth/callback') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const state = String(parsed.state || '');
      const code = String(parsed.code || '');
      const redirectUri = String(parsed.redirect_uri || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!state || !code || !redirectUri) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'state_code_redirect_uri_required' }));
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
      const canonical = `cloud-provider-oauth-callback|${owner}|${state}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // State konsumieren (Single-Use, TTL-Check)
      const stRows = db.exec(
        `SELECT owner_aregoland_id, provider, label, expires_at
           FROM user_cloud_oauth_states WHERE state = ?`,
        [state],
      );
      if (!stRows.length || !stRows[0].values.length) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_state_unknown' }));
        return;
      }
      const [stOwner, stProvider, stLabel, stExpiresAt] = stRows[0].values[0];
      db.run(`DELETE FROM user_cloud_oauth_states WHERE state = ?`, [state]);
      if (String(stOwner) !== owner) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_state_owner_mismatch' }));
        return;
      }
      if (Date.now() > Number(stExpiresAt)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_state_expired' }));
        return;
      }
      const provider = String(stProvider);
      const label = String(stLabel || '');
      const clientId = provider === 'onedrive' ? process.env.ONEDRIVE_CLIENT_ID : process.env.GDRIVE_CLIENT_ID;
      const clientSecret = provider === 'onedrive' ? process.env.ONEDRIVE_CLIENT_SECRET : process.env.GDRIVE_CLIENT_SECRET;
      if (!clientId || !clientSecret) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_not_configured', provider }));
        return;
      }
      // Code-Exchange
      const tokenUrl = provider === 'onedrive'
        ? `${process.env.MS_OAUTH_BASE || 'https://login.microsoftonline.com/common/oauth2/v2.0'}/token`
        : `${process.env.GDRIVE_OAUTH_BASE || 'https://oauth2.googleapis.com'}/token`;
      const params = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      });
      if (provider === 'onedrive') {
        params.set('scope', 'Files.ReadWrite offline_access');
      }
      let tokenJson;
      try {
        const tokRes = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const text = await tokRes.text();
        if (!tokRes.ok) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'oauth_code_exchange_failed', detail: text.slice(0, 300) }));
          return;
        }
        tokenJson = JSON.parse(text);
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_provider_unreachable', detail: err.message }));
        return;
      }
      const refreshToken = String(tokenJson.refresh_token || '');
      const accessToken = String(tokenJson.access_token || '');
      const expiresIn = Number(tokenJson.expires_in || 3600);
      if (!refreshToken) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'oauth_no_refresh_token', hint: 'Anbieter hat keinen refresh_token mitgegeben (offline_access fehlt?)' }));
        return;
      }
      const accountId = randomUUID();
      const nowIso = new Date().toISOString();
      const cleanCfg = {
        refresh_token: refreshToken,
        access_token: accessToken,
        expires_at: Date.now() + expiresIn * 1000,
      };
      const encrypted = encryptConfigJson(JSON.stringify(cleanCfg));
      db.run(
        `INSERT INTO user_cloud_provider_accounts
           (id, owner_aregoland_id, provider, label, config, created_at, updated_at, last_test_at, last_test_ok)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [accountId, owner, provider, label, encrypted, nowIso, nowIso, nowIso],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        account: {
          id: accountId,
          provider,
          label,
          created_at: nowIso,
          updated_at: nowIso,
          last_test_at: nowIso,
          last_test_ok: true,
        },
      }));
    } catch (err) {
      console.error('[Cloud-1224c] POST /user-cloud-provider/oauth/callback:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-provider/:id/test — Verbindungs-Test gegen den Anbieter.
  // Body: { owner, signature, timestamp }
  // Canonical: `cloud-provider-test|<id>|<owner>|<ts>`
  if (req.method === 'POST' && /^\/user-cloud-provider\/[^/]+\/test$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const accountId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-provider-test|${accountId}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const accRows = db.exec(
        `SELECT provider FROM user_cloud_provider_accounts WHERE id = ? AND owner_aregoland_id = ?`,
        [String(accountId), owner],
      );
      if (!accRows.length || !accRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_not_found' }));
        return;
      }
      const provider = String(accRows[0].values[0][0]);
      const cfg = hydrateAccountConfig(db, provider, String(accountId), owner);
      if (!cfg) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_config_corrupt' }));
        return;
      }
      const adapter = createStorageAdapter(provider, cfg);
      let okTest = false;
      let detail = '';
      try {
        okTest = await adapter.testConnection();
      } catch (err) {
        detail = err.message || String(err);
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE user_cloud_provider_accounts SET last_test_at = ?, last_test_ok = ?, updated_at = ? WHERE id = ?`,
        [nowIso, okTest ? 1 : 0, nowIso, String(accountId)],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: okTest, detail, last_test_at: nowIso }));
    } catch (err) {
      console.error('[Cloud-1224c] POST /user-cloud-provider/:id/test:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /user-cloud-provider/:id — Account entfernen. Body: { owner,
  // signature, timestamp }. Canonical: `cloud-provider-delete|<id>|<owner>|<ts>`.
  // Achtung: bestehende Chain-Einträge mit `account_id = <id>` bleiben in der
  // DB, fallen aber beim Resolve auf einen Null-Adapter zurück (Account weg
  // → klare Fehlermeldung beim nächsten Upload). UI muss vor Delete warnen.
  if (req.method === 'DELETE' && /^\/user-cloud-provider\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const accountId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-provider-delete|${accountId}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const accRows = db.exec(
        `SELECT id FROM user_cloud_provider_accounts WHERE id = ? AND owner_aregoland_id = ?`,
        [String(accountId), owner],
      );
      if (!accRows.length || !accRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_not_found' }));
        return;
      }
      db.run(
        `DELETE FROM user_cloud_provider_accounts WHERE id = ? AND owner_aregoland_id = ?`,
        [String(accountId), owner],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, account_id: String(accountId) }));
    } catch (err) {
      console.error('[Cloud-1224c] DELETE /user-cloud-provider/:id:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1222b: Nutzer-Wolke (Card 10.x, Phase 1 Server-Foundation) ───
  //
  // Datenmodell: `user_cloud_folders` (Ordner-Hierarchie pro Nutzer; Top-
  // Ebene = `parent_folder_id IS NULL`) und `user_cloud_files` (Datei-
  // Metadaten — Name, Größe, MIME, Storage-Key). Der Datei-Inhalt selbst
  // liegt clientseitig verschlüsselt direkt beim Storage-Anbieter; der
  // Server-Schicht reicht die `storage_key`-Pointer und die signierten
  // Upload-/Download-URLs durch.
  //
  // Auth (alle Endpoints): Header `x-aregoland-id` muss == Owner sein, plus
  // beim Setz-Zugriff (POST/PATCH/DELETE) ECDSA-Signatur über einen
  // kanonischen String wie `cloud-folder-create|<owner>|<name>|<parent>|<ts>`.
  // Pattern wie /space-node/claim aus Card 6.73 Sub b (Audit 1220b). Skew
  // ±60 s. GET-Endpunkte schützen nur per Header — gefiltert wird strikt
  // nach Owner, fremde Inhalte sind unsichtbar.
  if (req.method === 'GET' && (req.url === '/user-cloud-folder' || req.url.startsWith('/user-cloud-folder?'))) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const parentRaw = url.searchParams.get('parent');
      // parent leer / nicht gesetzt → Top-Ebene. parent=null akzeptieren wir
      // auch (Convenience für Clients, die einen String setzen).
      const isTop = !parentRaw || parentRaw === 'null';
      let rows;
      if (isTop) {
        rows = db.exec(
          `SELECT id, owner_aregoland_id, parent_folder_id, name, storage_provider, storage_config, created_at, updated_at, bookmark_mode
             FROM user_cloud_folders WHERE owner_aregoland_id = ? AND parent_folder_id IS NULL
             ORDER BY name ASC`,
          [String(callerId)],
        );
      } else {
        rows = db.exec(
          `SELECT id, owner_aregoland_id, parent_folder_id, name, storage_provider, storage_config, created_at, updated_at, bookmark_mode
             FROM user_cloud_folders WHERE owner_aregoland_id = ? AND parent_folder_id = ?
             ORDER BY name ASC`,
          [String(callerId), String(parentRaw)],
        );
      }
      const folders = rows.length && rows[0].values.length
        ? rows[0].values.map(cloudFolderRowToPublic)
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ folders, parent_folder_id: isTop ? null : String(parentRaw) }));
    } catch (err) {
      console.error('[Cloud-1222b] GET /user-cloud-folder:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /user-cloud-folder — Ordner anlegen. Body:
  // { owner, parent_folder_id?, name, storage_provider?, signature, timestamp }
  // Top-Ordner (parent leer) erhält storage_provider; Unterordner erben den
  // Provider des Top-Ordners zur Schreibzeit (für Übersicht im Result).
  if (req.method === 'POST' && req.url === '/user-cloud-folder') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const name = String(parsed.name || '').trim();
      const parentFolderIdRaw = parsed.parent_folder_id;
      const parentFolderId = parentFolderIdRaw ? String(parentFolderIdRaw) : null;
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      // 1227b: Unterscheidung explizite Endkunden-Wahl vs. Server-interner
      // Default-Fallback. Bei expliziter Wahl muss der Provider in ACCEPTED
      // stehen (aregoland-hetzner ist seit 1227b ausgeschlossen); ohne
      // explizite Wahl fällt der Top-Ordner auf den Server-internen Default
      // (DEFAULT_STORAGE_PROVIDER = aregoland-hetzner) zurück — Übergang bis
      // der Erst-Setup-Wizard (1227e, Folge-Aufgabe) live ist.
      const providerExplicit =
        typeof parsed.storage_provider === 'string' && parsed.storage_provider.trim() !== '';
      const providerRaw = providerExplicit
        ? String(parsed.storage_provider).trim()
        : DEFAULT_STORAGE_PROVIDER;
      if (!owner || !name) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner und name erforderlich' }));
        return;
      }
      if (owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-folder-create|${owner}|${name}|${parentFolderId ?? ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Provider-Auflösung: bei Unterordner Provider des Top-Vorfahren übernehmen,
      // bei Top-Ordner den vom Caller gewünschten (Default `aregoland-hetzner`).
      let storageProvider = providerRaw;
      let storageConfig = '{}';
      if (parentFolderId) {
        const parent = findCloudFolder(parentFolderId, owner);
        if (!parent) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'parent_folder_not_found' }));
          return;
        }
        const top = findTopCloudFolder(parentFolderId, owner);
        if (top) {
          storageProvider = top.storage_provider;
          storageConfig = JSON.stringify(top.storage_config || {});
        }
      } else {
        // 1227b: Explizite Endkunden-Wahl gegen ACCEPTED validieren. Server-
        // interner Default-Fallback (providerExplicit=false → storageProvider
        // == DEFAULT_STORAGE_PROVIDER) bleibt erlaubt, damit Bestand-Code-Pfade
        // und Übergangs-Setups (vor 1227e-Wizard) den internen Default ziehen
        // dürfen, ohne dass der Client einen Provider angeben muss.
        if (providerExplicit && !ACCEPTED_STORAGE_PROVIDERS.includes(storageProvider)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'provider_not_accepted',
            accepted: ACCEPTED_STORAGE_PROVIDERS,
          }));
          return;
        }
        // Phase 1: für 'aregoland-hetzner' immer '{}' (S3-Creds aus Env).
        storageConfig = '{}';
      }
      const id = generateCloudFolderId();
      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO user_cloud_folders (id, owner_aregoland_id, parent_folder_id, name, storage_provider, storage_config, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, owner, parentFolderId, name, storageProvider, storageConfig, nowIso, nowIso],
      );
      const folder = findCloudFolder(id, owner);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, folder }));
    } catch (err) {
      console.error('[Cloud-1222b] POST /user-cloud-folder:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-folder/:id/bookmark-mode — Lesezeichen-Modus pro Top-
  // Ordner an-/abschalten (Card 10.1 Modell b). Body:
  // { owner, enabled, signature, timestamp }
  // Canonical: `cloud-folder-bookmark|<top_id>|<owner>|<0|1>|<ts>`.
  // Wirkung: im Bookmark-Modus ersetzt der Plus-Knopf den Upload durch eine
  // URL-Eingabe. Bestehende Tresor-Dateien bleiben unverändert — der Modus
  // wirkt nur auf neue Einträge, sodass ein versehentlicher Toggle nicht
  // alte Dateien lesbar macht.
  if (req.method === 'POST' && /^\/user-cloud-folder\/[^/]+\/bookmark-mode$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const enabled = parsed.enabled === true || parsed.enabled === 1;
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const folder = findCloudFolder(folderId, owner);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopCloudFolder(folderId, owner) || folder;
      const canonical = `cloud-folder-bookmark|${top.id}|${owner}|${enabled ? 1 : 0}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE user_cloud_folders SET bookmark_mode = ?, updated_at = ? WHERE id = ? AND owner_aregoland_id = ?`,
        [enabled ? 1 : 0, nowIso, top.id, owner],
      );
      const refreshed = findCloudFolder(top.id, owner);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, folder: refreshed }));
    } catch (err) {
      console.error('[Cloud-1224c] POST /user-cloud-folder/:id/bookmark-mode:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-file/bookmark — Lesezeichen-Eintrag (Card 10.1 Modell b).
  // Statt Upload-URL/Commit-Pärchen: ein einziger Endpoint, der einen Datei-
  // Eintrag mit `external_url` anlegt. Body:
  // { owner, folder_id, name, mime_type?, external_url, signature, timestamp }
  // Canonical: `cloud-file-bookmark|<owner>|<folder_id>|<name>|<external_url>|<ts>`.
  // Ordner muss `bookmark_mode = 1` haben — sonst 409, damit Tresor-Ordner
  // nicht versehentlich gemischte Inhalte bekommen.
  if (req.method === 'POST' && req.url === '/user-cloud-file/bookmark') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const folderId = String(parsed.folder_id || '');
      const name = String(parsed.name || '').trim();
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const externalUrl = String(parsed.external_url || '').trim();
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!folderId || !name || !externalUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_id_name_external_url_required' }));
        return;
      }
      // URL-Schema-Whitelist: http/https. file://, javascript: usw. raus.
      if (!/^https?:\/\//i.test(externalUrl)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'external_url_scheme_invalid' }));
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
      const canonical = `cloud-file-bookmark|${owner}|${folderId}|${name}|${externalUrl}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const folder = findCloudFolder(folderId, owner);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopCloudFolder(folderId, owner) || folder;
      if (!top.bookmark_mode) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_in_bookmark_mode' }));
        return;
      }
      const fileId = generateCloudFileId();
      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO user_cloud_files
           (id, owner_aregoland_id, folder_id, name, mime_type, size_bytes,
            storage_provider, storage_key, created_at, external_url)
         VALUES (?, ?, ?, ?, ?, 0, 'bookmark', '', ?, ?)`,
        [fileId, owner, folderId, name, mimeType, nowIso, externalUrl],
      );
      const created = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ?`,
        [fileId],
      );
      const file = created.length && created[0].values.length
        ? cloudFileRowToPublic(created[0].values[0])
        : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file }));
    } catch (err) {
      console.error('[Cloud-1224c] POST /user-cloud-file/bookmark:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // PATCH /user-cloud-folder/:id — umbenennen oder verschieben. Body:
  // { owner, name?, parent_folder_id?, signature, timestamp }
  if (req.method === 'PATCH' && /^\/user-cloud-folder\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const nameRaw = parsed.name === undefined ? null : String(parsed.name).trim();
      const parentRaw = parsed.parent_folder_id === undefined ? undefined : parsed.parent_folder_id;
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const newParentField = parentRaw === undefined ? '' : (parentRaw === null ? '' : String(parentRaw));
      const canonical = `cloud-folder-update|${folderId}|${owner}|${nameRaw ?? ''}|${newParentField}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = findCloudFolder(folderId, owner);
      if (!existing) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const newName = nameRaw === null ? existing.name : nameRaw;
      let newParent = existing.parent_folder_id;
      if (parentRaw !== undefined) {
        newParent = parentRaw === null ? null : String(parentRaw);
        if (newParent) {
          if (newParent === folderId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'cannot_move_into_self' }));
            return;
          }
          const newParentFolder = findCloudFolder(newParent, owner);
          if (!newParentFolder) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'new_parent_not_found' }));
            return;
          }
          // Zyklen verhindern — neuer Eltern-Pfad darf den Ordner selbst nicht enthalten.
          let cursor = newParentFolder;
          let safety = 64;
          while (cursor && cursor.parent_folder_id && safety-- > 0) {
            if (cursor.parent_folder_id === folderId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'cycle_detected' }));
              return;
            }
            cursor = findCloudFolder(cursor.parent_folder_id, owner);
          }
        }
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE user_cloud_folders SET name = ?, parent_folder_id = ?, updated_at = ? WHERE id = ? AND owner_aregoland_id = ?`,
        [newName, newParent, nowIso, folderId, owner],
      );
      const folder = findCloudFolder(folderId, owner);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, folder }));
    } catch (err) {
      console.error('[Cloud-1222b] PATCH /user-cloud-folder:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /user-cloud-folder/:id — kaskadierende Löschung. Body:
  // { owner, signature, timestamp }
  if (req.method === 'DELETE' && /^\/user-cloud-folder\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-folder-delete|${folderId}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const folder = findCloudFolder(folderId, owner);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const { folders, files } = await collectCloudFolderSubtree(folderId, owner);
      // Storage erst räumen (so weit möglich), dann DB. Fehler beim Storage
      // werden geloggt aber nicht propagiert — der DB-Eintrag verschwindet
      // trotzdem, der nächste Maintenance-Tick räumt Storage-Reste auf.
      // 1224b: Lösch-Adapter über den in den Datei-Metadaten hinterlegten
      // Provider auflösen, nicht über die aktuelle Chain — sonst landet die
      // Lösch-Op beim falschen Bucket wenn die Chain seit dem Upload neu
      // sortiert wurde.
      for (const file of files) {
        try {
          const adapter = resolveCloudFolderAdapterByProvider(
            file.folder_id, owner, file.storage_provider,
          );
          if (adapter) await adapter.deleteFile(file.storage_key);
        } catch (storageErr) {
          console.error('[Cloud-1222b] Storage-Löschung fehlgeschlagen:', file.storage_key, storageErr.message);
        }
        // 1243: alle alten Versionen aus dem Storage räumen.
        try {
          const verRows = db.exec(
            `SELECT id, storage_provider, storage_key FROM user_cloud_file_versions WHERE file_id = ?`,
            [file.id],
          );
          if (verRows.length && verRows[0].values.length) {
            for (const [, vProv, vKey] of verRows[0].values) {
              try {
                const adp = resolveCloudFolderAdapterByProvider(
                  file.folder_id, owner, String(vProv),
                );
                if (adp) await adp.deleteFile(String(vKey));
              } catch (storageErr) {
                console.error('[Cloud-1243] Versions-Storage-Löschung fehlgeschlagen:', vKey, storageErr.message);
              }
            }
          }
        } catch {}
      }
      // Dann DB — Reihenfolge egal, da keine FK-Constraints aktiv sind.
      for (const file of files) {
        db.run(`DELETE FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`, [file.id, owner]);
        // Aufgabe 1226a: Replica-Bookkeeping mit weg.
        try { db.run(`DELETE FROM user_cloud_file_replicas WHERE file_id = ?`, [file.id]); } catch {}
        // 1243: Versions-Reihen mit weg.
        try { db.run(`DELETE FROM user_cloud_file_versions WHERE file_id = ?`, [file.id]); } catch {}
        // 1253a: Tag-Reihen mit weg.
        try { db.run(`DELETE FROM user_cloud_file_tags WHERE file_id = ?`, [file.id]); } catch {}
      }
      for (const f of folders) {
        db.run(`DELETE FROM user_cloud_folders WHERE id = ? AND owner_aregoland_id = ?`, [f.id, owner]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        deleted_folders: folders.length,
        deleted_files: files.length,
      }));
    } catch (err) {
      console.error('[Cloud-1222b] DELETE /user-cloud-folder:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1224b: Provider-Chain pro Top-Ordner (Card 10.2) ─────────────
  //
  // GET /user-cloud-folder/:id/providers — Chain für den (Top-)Ordner. Wenn
  // :id ein Unterordner ist, antwortet der Endpoint mit der Chain des Top-
  // Ordners (folgt parent_folder_id). Antwort enthält `accepted_providers`
  // und `known_providers` als UI-Hinweis, welche Werte gesetzt werden dürfen.
  if (req.method === 'GET' && /^\/user-cloud-folder\/[^/]+\/providers$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const folder = findCloudFolder(folderId, String(callerId));
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopCloudFolder(folderId, String(callerId)) || folder;
      const chain = resolveCloudFolderAdapterChain(db, 'user', top.id);
      const providers = chain.map((c) => ({
        position: c.position,
        provider: c.provider,
        config: c.publicConfig ?? c.config,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        folder_id: top.id,
        providers,
        accepted_providers: ACCEPTED_STORAGE_PROVIDERS,
        known_providers: KNOWN_STORAGE_PROVIDERS,
        default_provider: DEFAULT_STORAGE_PROVIDER,
      }));
    } catch (err) {
      console.error('[Cloud-1224b] GET /user-cloud-folder/:id/providers:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // PUT /user-cloud-folder/:id/providers — komplette Chain ersetzen. Body:
  // { owner, providers: [{ provider, config? }, …], signature, timestamp }
  // Kanonische Signatur: `cloud-folder-providers|<top_id>|<owner>|<provider_csv>|<ts>`
  // wobei provider_csv die geordnete Liste der provider-Identifier ist
  // (z.B. „aregoland-hetzner,custom-s3"). Configs sind nicht signiert — sie
  // enthalten Creds, die nicht im Signatur-Hash auftauchen sollen; der
  // Identitäts-Header schützt sie gegen Fremdzugriff.
  if (req.method === 'PUT' && /^\/user-cloud-folder\/[^/]+\/providers$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const providers = Array.isArray(parsed.providers) ? parsed.providers : null;
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!Array.isArray(providers) || providers.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'providers_required' }));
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
      const folder = findCloudFolder(folderId, owner);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      // Chain hängt am Top-Ordner. Wenn :id ein Unterordner ist, wirkt die
      // Operation auf den Top-Vorfahren (UI ruft mit Top-ID, aber wir sichern
      // den Pfad auch für falsche Aufrufer ab).
      const top = findTopCloudFolder(folderId, owner) || folder;

      // Validierung: jeder Provider muss bekannt + akzeptiert sein, Configs
      // sind Object-Form. Doppelte Provider werden zugelassen (z.B. zwei S3-
      // Buckets unter custom-s3 mit unterschiedlicher Config).
      // 1224c: Account-basierte Provider (`onedrive`/`google-drive`/`nextcloud`)
      // dürfen in der Chain nur `{ account_id: "<uuid>" }` als Config tragen;
      // die echten Credentials liegen im Wallet (`user_cloud_provider_accounts`).
      // Das Wallet wird hier auch auf Ownership geprüft — Fremd-Account-IDs
      // werden mit 403 abgelehnt, sonst könnte ein Nutzer einen fremden
      // Refresh-Token in seine Chain einsetzen.
      const sanitized = [];
      for (let i = 0; i < providers.length; i++) {
        const entry = providers[i];
        const prov = String(entry?.provider || '');
        if (!ACCEPTED_STORAGE_PROVIDERS.includes(prov)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'provider_not_accepted',
            position: i,
            provider: prov,
            accepted: ACCEPTED_STORAGE_PROVIDERS,
          }));
          return;
        }
        const cfg = (entry?.config && typeof entry.config === 'object') ? entry.config : {};
        let cfgJson;
        if (prov === 'aregoland-hetzner') {
          cfgJson = '{}';
        } else if (ACCOUNT_BASED_PROVIDERS.includes(prov)) {
          const accountId = String(cfg.account_id || '');
          if (!accountId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: 'account_id_required',
              position: i,
              provider: prov,
            }));
            return;
          }
          const accRows = db.exec(
            `SELECT provider FROM user_cloud_provider_accounts WHERE id = ? AND owner_aregoland_id = ?`,
            [accountId, owner],
          );
          if (!accRows.length || !accRows[0].values.length) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: 'account_not_owned',
              position: i,
              provider: prov,
              account_id: accountId,
            }));
            return;
          }
          if (String(accRows[0].values[0][0]) !== prov) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: 'account_provider_mismatch',
              position: i,
              provider: prov,
              account_id: accountId,
              actual_provider: String(accRows[0].values[0][0]),
            }));
            return;
          }
          cfgJson = JSON.stringify({ account_id: accountId });
        } else {
          cfgJson = JSON.stringify(cfg);
        }
        sanitized.push({ position: i, provider: prov, configJson: cfgJson });
      }

      const providerCsv = sanitized.map((s) => s.provider).join(',');
      const canonical = `cloud-folder-providers|${top.id}|${owner}|${providerCsv}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }

      // Atomar ersetzen — alte Einträge weg, neue setzen.
      // 1224d: Configs für Cred-Provider (custom-s3, webdav, sftp) werden
      // verschlüsselt persistiert (`maybeEncryptConfigJson`), damit ein DB-
      // Dump nicht direkt die Secrets preisgibt.
      db.run(`DELETE FROM user_cloud_folder_providers WHERE folder_id = ?`, [top.id]);
      for (const s of sanitized) {
        const stored = maybeEncryptConfigJson(s.provider, s.configJson);
        db.run(
          `INSERT INTO user_cloud_folder_providers (folder_id, position, provider, config) VALUES (?, ?, ?, ?)`,
          [top.id, s.position, s.provider, stored],
        );
      }
      // Legacy-Spalte `storage_provider`/`storage_config` im Top-Ordner mit
      // dem ersten Chain-Eintrag synchron halten (für `cloudFolderRowToPublic`-
      // Konsumenten, die noch nicht auf die Chain umgestellt sind). Auch hier
      // verschlüsselt gespiegelt — die Spalte ist nur Lese-Beschleuniger.
      const first = sanitized[0];
      const firstStored = maybeEncryptConfigJson(first.provider, first.configJson);
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE user_cloud_folders SET storage_provider = ?, storage_config = ?, updated_at = ? WHERE id = ?`,
        [first.provider, firstStored, nowIso, top.id],
      );

      const chain = resolveCloudFolderAdapterChain(db, 'user', top.id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        folder_id: top.id,
        providers: chain.map((c) => ({ position: c.position, provider: c.provider, config: c.publicConfig ?? c.config })),
      }));
    } catch (err) {
      console.error('[Cloud-1224b] PUT /user-cloud-folder/:id/providers:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1224d: Verbindungs-Test pro Provider ─────────────────────────
  //
  // POST /user-cloud-test-connection — baut ad-hoc einen Adapter aus
  // { provider, config } und ruft `adapter.testConnection()`. Antwort:
  // `{ ok: true|false, detail?: "<message>" }`. Body wird ECDSA-signiert
  // (Identitäts-Header == Owner), aber die Config selbst geht **nicht** in
  // den Canonical-String ein — sie enthält Creds, die nicht im Signatur-Hash
  // landen sollen. Das Header-Authorisierungspattern schützt sie gegen
  // Fremdzugriff.
  if (req.method === 'POST' && req.url === '/user-cloud-test-connection') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const provider = String(parsed.provider || '');
      const config = (parsed.config && typeof parsed.config === 'object') ? parsed.config : {};
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!ACCEPTED_STORAGE_PROVIDERS.includes(provider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'provider_not_accepted',
          accepted: ACCEPTED_STORAGE_PROVIDERS,
        }));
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
      const canonical = `cloud-test-connection|${owner}|${provider}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      try {
        const adapter = createStorageAdapter(provider, config);
        const success = await adapter.testConnection();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: Boolean(success), provider }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, provider, detail: String(err?.message || err) }));
      }
    } catch (err) {
      console.error('[Cloud-1224d] POST /user-cloud-test-connection:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1224d: Server-Proxy für WebDAV/SFTP-Adapter ─────────────────
  //
  // S3-Provider liefern presigned URLs, mit denen der Client direkt PUT/GET
  // gegen das Storage spricht — kein Server-Pipe nötig. WebDAV und SFTP
  // haben kein presigning: Credentials müssen serverseitig bleiben. Die
  // Adapter-Schicht (storage.js) wirft bei `getUploadUrl`/`getFileUrl` für
  // diese Kinds bewusst, sodass der Upload-/Download-URL-Endpoint hier eine
  // Proxy-URL mintet. Der Client lädt verschlüsselten Brei zu dieser URL,
  // der Server reicht ihn an das Backend weiter — Klartext kommt nirgends
  // durch (E2E-Layer hat schon verschlüsselt).
  //
  // Token-Format: base64url(JSON) + "." + base64url(HMAC-SHA256). HMAC-
  // Schlüssel kommt aus `CREDENTIAL_KEY` (gleicher Cred-Schlüssel hashed
  // für andere Domäne) — bindet Tokens an die Server-Installation. Token
  // läuft nach `exp` ab (60 s standard für Upload, 60 s für Download).
  if (req.method === 'PUT' && req.url.startsWith('/user-cloud-proxy/upload')) {
    try {
      const url = new URL(req.url, 'http://x');
      const token = url.searchParams.get('token') || '';
      const payload = verifyProxyToken(token);
      if (!payload || payload.scope !== 'user-cloud-upload') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      if (Date.now() > Number(payload.exp || 0)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_expired' }));
        return;
      }
      // Adapter aus der Chain neu auflösen — Config darf inzwischen geändert
      // worden sein, aber Provider und Storage-Key sind in den Token gegossen.
      const chain = resolveCloudFolderAdapterChain(db, 'user', String(payload.folder_id));
      const entry = chain.find((c) => c.provider === payload.provider);
      if (!entry) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'provider_removed' }));
        return;
      }
      const body = await readBodyBuffer(req);
      const contentType = req.headers['content-type'] || 'application/octet-stream';
      await entry.adapter.uploadFile(String(payload.storage_key), body, contentType);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1224d] PUT /user-cloud-proxy/upload:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upload_failed', detail: String(err?.message || err) }));
    }
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/user-cloud-proxy/download')) {
    try {
      const url = new URL(req.url, 'http://x');
      const token = url.searchParams.get('token') || '';
      const payload = verifyProxyToken(token);
      if (!payload || payload.scope !== 'user-cloud-download') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      if (Date.now() > Number(payload.exp || 0)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_expired' }));
        return;
      }
      const chain = resolveCloudFolderAdapterChain(db, 'user', String(payload.folder_id));
      const entry = chain.find((c) => c.provider === payload.provider);
      if (!entry) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'provider_removed' }));
        return;
      }
      if (typeof entry.adapter.downloadFile !== 'function') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_no_download_pipe' }));
        return;
      }
      const buf = await entry.adapter.downloadFile(String(payload.storage_key));
      res.writeHead(200, {
        'Content-Type': String(payload.mime_type || 'application/octet-stream'),
        'Content-Length': buf.length,
      });
      res.end(buf);
    } catch (err) {
      console.error('[Cloud-1224d] GET /user-cloud-proxy/download:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'download_failed', detail: String(err?.message || err) }));
    }
    return;
  }

  // ── Aufgabe 1227c: Aregoland-Desktop Cross-Device-Pfad ──────────────────────
  //
  // POST /aregoland-desktop/bridge-request — Anfrager (z. B. Browser auf dem
  // Handy) löst einen `tauri-bridge:`-Marker auf. Body:
  //   { token, requester, signature, timestamp }
  // `token` ist das in der upload-/download-url-Antwort eingebettete
  // `desktop_bridge_token` (HMAC-signiert vom Server). `signature` ist die
  // Anfrager-Signatur über `desktop-bridge|<requester>|<token>|<timestamp>`,
  // damit gestohlene Tokens nicht ohne Anfrager-Privatschlüssel laufen.
  // Server findet die Tauri-WS-Session des `owner_id` aus dem Token-Body:
  //   - online  → mintet einen Relay-Token (5-15 min) und liefert die
  //               passende `relay_url` zurück. Anfrager piped die Bytes
  //               dort hin (oder zieht sie dort runter).
  //   - offline → puffert die Anfrage in `desktopRequestQueue` (24h TTL,
  //               nur Metadaten) und meldet `desktop_offline` zurück.
  //               Beim nächsten Tauri-Reconnect bekommt der Anfrager über
  //               seine Inbox einen `desktop_back_online`-Push, kann den
  //               Retry auslösen.
  if (req.method === 'POST' && req.url === '/aregoland-desktop/bridge-request') {
    try {
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const rawToken = String(parsed.token || '');
      const requester = String(parsed.requester || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!rawToken || !requester) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_and_requester_required' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number' || !Number.isFinite(timestamp)
          || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_skew_or_signature_missing' }));
        return;
      }
      const bridge = verifyDesktopBridgeToken(rawToken);
      if (!bridge) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_bridge_token' }));
        return;
      }
      if (bridge.requester_id !== requester) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_mismatch' }));
        return;
      }
      const canonical = `desktop-bridge|${requester}|${rawToken}|${timestamp}`;
      const sigOk = await verifyEcdsaSignature(requester, String(signature), canonical);
      if (!sigOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const owner = String(bridge.owner_id);
      const op = String(bridge.op);
      const storageKey = String(bridge.storage_key);
      const mimeType = String(bridge.mime_type || 'application/octet-stream');
      const tauri = findDesktopSession(owner);
      if (tauri) {
        const requestId = randomUUID();
        const relayExp = Date.now() + DESKTOP_RELAY_TTL_MS;
        const relayToken = mintProxyToken({
          scope: 'aregoland-desktop-relay',
          op,
          owner_id: owner,
          requester_id: requester,
          storage_key: storageKey,
          mime_type: mimeType,
          request_id: requestId,
          exp: relayExp,
        });
        const segment = op === 'download' ? 'download' : (op === 'delete' ? 'delete' : 'upload');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          mode: 'live',
          request_id: requestId,
          relay_url: `/aregoland-desktop/relay/${segment}?token=${encodeURIComponent(relayToken)}`,
        }));
        return;
      }
      const requestId = randomUUID();
      const now = Date.now();
      queueDesktopRequest(owner, {
        request_id: requestId,
        op,
        storage_key: storageKey,
        mime_type: mimeType,
        size_bytes: Number(parsed.size_bytes || 0),
        requester_id: requester,
        queued_at: now,
        expires: now + DESKTOP_QUEUE_TTL_MS,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: false,
        mode: 'queued',
        error: 'desktop_offline',
        request_id: requestId,
        message: 'Die PC-Wolke ist gerade offline. Wir versuchen es automatisch nochmal, sobald sie online ist.',
      }));
    } catch (err) {
      console.error('[Cloud-1227c] POST /aregoland-desktop/bridge-request:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bridge_request_failed', detail: String(err?.message || err) }));
    }
    return;
  }

  // PUT /aregoland-desktop/relay/upload?token=<relay-token> — Anfrager piped
  // die (bereits clientseitig verschlüsselten) Bytes an den Server, der sie
  // live als base64-Chunks (`desktop_relay_upload_chunk`) über die Tauri-WS
  // weiterreicht. Keine Server-Persistenz: Chunks gehen direkt aus dem
  // req-Stream raus, der Server hält nur den aktuellen Chunk-Puffer im
  // Arbeitsspeicher. Tauri-Seite akkumuliert im Webview-RAM, schreibt am
  // Ende mit `desktop_write_file` an den lokalen Pfad.
  if (req.method === 'PUT' && req.url.startsWith('/aregoland-desktop/relay/upload')) {
    try {
      const url = new URL(req.url, 'http://x');
      const payload = verifyDesktopRelayToken(url.searchParams.get('token') || '');
      if (!payload) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_relay_token' }));
        return;
      }
      if (payload.op !== 'upload') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'op_mismatch' }));
        return;
      }
      const tauri = findDesktopSession(String(payload.owner_id));
      if (!tauri) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'desktop_offline' }));
        return;
      }
      const requestId = String(payload.request_id);
      const totalHeader = Number(req.headers['content-length'] || 0);

      let ackResolve, ackReject, doneResolve, doneReject;
      const ackPromise = new Promise((r, j) => { ackResolve = r; ackReject = j; });
      const donePromise = new Promise((r, j) => { doneResolve = r; doneReject = j; });
      const ackTimer = setTimeout(() => ackReject(new Error('tauri_ack_timeout')), 30_000);

      const cleanup = (err) => {
        clearTimeout(ackTimer);
        if (err) { try { doneReject(err); } catch {} try { ackReject(err); } catch {} }
        desktopRelays.delete(requestId);
      };

      desktopRelays.set(requestId, {
        ws: tauri,
        op: 'upload',
        expires: Date.now() + DESKTOP_RELAY_TTL_MS,
        cleanup,
        onMessage(m) {
          if (m.type === 'desktop_relay_ack') {
            clearTimeout(ackTimer);
            if (m.ok) ackResolve(); else ackReject(new Error(String(m.error || 'tauri_ack_failed')));
          } else if (m.type === 'desktop_relay_done') {
            if (m.ok) doneResolve(Number(m.bytes_written || 0));
            else      doneReject(new Error(String(m.error || 'tauri_write_failed')));
          }
        },
      });

      try {
        tauri.send(JSON.stringify({
          type: 'desktop_relay_upload_open',
          request_id: requestId,
          storage_key: String(payload.storage_key),
          mime_type: String(payload.mime_type),
          total_bytes: totalHeader || null,
        }));
      } catch (sendErr) {
        cleanup(sendErr);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tauri_send_failed' }));
        return;
      }

      await ackPromise;

      let seq = 0;
      let bytesPiped = 0;
      let pumpError = null;
      req.on('data', (chunk) => {
        if (pumpError) return;
        let offset = 0;
        while (offset < chunk.length) {
          const slice = chunk.subarray(offset, offset + DESKTOP_CHUNK_SIZE);
          offset += slice.length;
          if (tauri.readyState !== 1) {
            pumpError = new Error('tauri_disconnected_mid_upload');
            doneReject(pumpError);
            req.destroy();
            return;
          }
          try {
            tauri.send(JSON.stringify({
              type: 'desktop_relay_upload_chunk',
              request_id: requestId,
              seq: seq++,
              data: Buffer.from(slice).toString('base64'),
            }));
          } catch (sendErr) {
            pumpError = sendErr;
            doneReject(sendErr);
            req.destroy();
            return;
          }
          bytesPiped += slice.length;
        }
      });
      req.on('end', () => {
        if (pumpError) return;
        try {
          tauri.send(JSON.stringify({
            type: 'desktop_relay_upload_chunk',
            request_id: requestId,
            seq: seq++,
            last: true,
          }));
        } catch (sendErr) {
          doneReject(sendErr);
        }
      });
      req.on('error', (err) => {
        pumpError = err;
        doneReject(err);
      });

      const bytesWritten = await donePromise;
      cleanup();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: bytesPiped, bytes_written: bytesWritten }));
    } catch (err) {
      console.error('[Cloud-1227c] PUT /aregoland-desktop/relay/upload:', err.message);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'relay_failed', detail: String(err?.message || err) }));
    }
    return;
  }

  // GET /aregoland-desktop/relay/download?token=<relay-token> — Anfrager
  // möchte Bytes aus der PC-Wolke ziehen. Server fragt die Tauri-WS, Tauri
  // liest die Datei lokal und schickt sie in base64-Chunks zurück, der
  // Server pipet sie in den HTTP-Response-Body. Auch hier kein Server-Cache.
  if (req.method === 'GET' && req.url.startsWith('/aregoland-desktop/relay/download')) {
    try {
      const url = new URL(req.url, 'http://x');
      const payload = verifyDesktopRelayToken(url.searchParams.get('token') || '');
      if (!payload) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_relay_token' }));
        return;
      }
      if (payload.op !== 'download') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'op_mismatch' }));
        return;
      }
      const tauri = findDesktopSession(String(payload.owner_id));
      if (!tauri) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'desktop_offline' }));
        return;
      }
      const requestId = String(payload.request_id);

      let headersSent = false;
      let resolveDone, rejectDone;
      const donePromise = new Promise((r, j) => { resolveDone = r; rejectDone = j; });
      const ackTimer = setTimeout(() => rejectDone(new Error('tauri_open_timeout')), 30_000);

      const cleanup = (err) => {
        clearTimeout(ackTimer);
        if (err) try { rejectDone(err); } catch {}
        desktopRelays.delete(requestId);
      };

      desktopRelays.set(requestId, {
        ws: tauri,
        op: 'download',
        expires: Date.now() + DESKTOP_RELAY_TTL_MS,
        cleanup,
        onMessage(m) {
          if (m.type === 'desktop_relay_ack') {
            clearTimeout(ackTimer);
            if (!m.ok) { rejectDone(new Error(String(m.error || 'tauri_open_failed'))); return; }
            if (!headersSent) {
              headersSent = true;
              const total = Number(m.total_bytes || 0);
              const headers = { 'Content-Type': String(payload.mime_type || 'application/octet-stream') };
              if (total > 0) headers['Content-Length'] = String(total);
              res.writeHead(200, headers);
            }
          } else if (m.type === 'desktop_relay_chunk') {
            if (!headersSent) {
              headersSent = true;
              res.writeHead(200, { 'Content-Type': String(payload.mime_type || 'application/octet-stream') });
            }
            if (m.data) {
              try { res.write(Buffer.from(String(m.data), 'base64')); } catch (writeErr) { rejectDone(writeErr); }
            }
            if (m.last) {
              try { res.end(); } catch {}
              resolveDone();
            }
          } else if (m.type === 'desktop_relay_done') {
            if (m.ok) {
              if (!headersSent) {
                headersSent = true;
                res.writeHead(200, { 'Content-Type': String(payload.mime_type || 'application/octet-stream') });
              }
              try { res.end(); } catch {}
              resolveDone();
            } else {
              rejectDone(new Error(String(m.error || 'tauri_read_failed')));
            }
          }
        },
      });

      try {
        tauri.send(JSON.stringify({
          type: 'desktop_relay_download_open',
          request_id: requestId,
          storage_key: String(payload.storage_key),
        }));
      } catch (sendErr) {
        cleanup(sendErr);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tauri_send_failed' }));
        return;
      }

      try {
        await donePromise;
        cleanup();
      } catch (err) {
        cleanup(err);
        if (!headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'relay_failed', detail: String(err?.message || err) }));
        } else {
          try { res.end(); } catch {}
        }
      }
    } catch (err) {
      console.error('[Cloud-1227c] GET /aregoland-desktop/relay/download:', err.message);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'relay_failed', detail: String(err?.message || err) }));
      }
    }
    return;
  }

  // DELETE /aregoland-desktop/relay/delete?token=<relay-token> — Löschanfrage
  // an Tauri. Antwortet idempotent (404 = ok). Server cached nichts.
  if (req.method === 'DELETE' && req.url.startsWith('/aregoland-desktop/relay/delete')) {
    try {
      const url = new URL(req.url, 'http://x');
      const payload = verifyDesktopRelayToken(url.searchParams.get('token') || '');
      if (!payload) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_relay_token' }));
        return;
      }
      if (payload.op !== 'delete') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'op_mismatch' }));
        return;
      }
      const tauri = findDesktopSession(String(payload.owner_id));
      if (!tauri) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'desktop_offline' }));
        return;
      }
      const requestId = String(payload.request_id);
      let resolveDone, rejectDone;
      const donePromise = new Promise((r, j) => { resolveDone = r; rejectDone = j; });
      const tmo = setTimeout(() => rejectDone(new Error('tauri_delete_timeout')), 30_000);
      desktopRelays.set(requestId, {
        ws: tauri,
        op: 'delete',
        expires: Date.now() + DESKTOP_RELAY_TTL_MS,
        cleanup(err) { clearTimeout(tmo); if (err) try { rejectDone(err); } catch {} desktopRelays.delete(requestId); },
        onMessage(m) {
          if (m.type === 'desktop_relay_done') {
            clearTimeout(tmo);
            if (m.ok) resolveDone();
            else      rejectDone(new Error(String(m.error || 'tauri_delete_failed')));
          }
        },
      });
      try {
        tauri.send(JSON.stringify({
          type: 'desktop_relay_delete',
          request_id: requestId,
          storage_key: String(payload.storage_key),
        }));
      } catch (sendErr) {
        clearTimeout(tmo);
        desktopRelays.delete(requestId);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tauri_send_failed' }));
        return;
      }
      await donePromise;
      desktopRelays.delete(requestId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1227c] DELETE /aregoland-desktop/relay/delete:', err.message);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'relay_failed', detail: String(err?.message || err) }));
    }
    return;
  }

  // GET /user-cloud-file?folder_id=...[&tag=...] — Datei-Liste in einem Ordner.
  // 1253a: optionaler `tag`-Filter — nur Dateien mit gesetztem Tag.
  if (req.method === 'GET' && req.url.startsWith('/user-cloud-file?')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const folderId = url.searchParams.get('folder_id') || '';
      const tagFilterRaw = url.searchParams.get('tag');
      const tagFilter = tagFilterRaw == null ? null : normalizeCloudFileTag(tagFilterRaw);
      if (!folderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_id erforderlich' }));
        return;
      }
      if (tagFilterRaw != null && !tagFilter) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tag_invalid' }));
        return;
      }
      const folder = findCloudFolder(folderId, String(callerId));
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const sqlBase = `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE owner_aregoland_id = ? AND folder_id = ?
             AND deleted_at IS NULL`;
      const rows = tagFilter
        ? db.exec(
            `${sqlBase}
               AND id IN (SELECT file_id FROM user_cloud_file_tags WHERE tag = ?)
             ORDER BY created_at DESC`,
            [String(callerId), String(folderId), tagFilter],
          )
        : db.exec(
            `${sqlBase}
             ORDER BY created_at DESC`,
            [String(callerId), String(folderId)],
          );
      const files = rows.length && rows[0].values.length
        ? rows[0].values.map(cloudFileRowToPublic)
        : [];
      attachTagsToCloudFiles('user', files);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ folder_id: String(folderId), files }));
    } catch (err) {
      console.error('[Cloud-1222b] GET /user-cloud-file:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /user-cloud-file/upload-url — signierte Upload-URL beim Provider
  // des Top-Ordners ziehen. Body:
  // { owner, folder_id, mime_type?, signature, timestamp }
  // Antwort enthält `file_id` und `storage_key` — diese muss der Client
  // beim folgenden /commit zurückschicken.
  if (req.method === 'POST' && req.url === '/user-cloud-file/upload-url') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const folderId = String(parsed.folder_id || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!folderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_id erforderlich' }));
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
      const canonical = `cloud-file-upload-url|${owner}|${folderId}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const folder = findCloudFolder(folderId, owner);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      // 1224b: Chain — alle Kandidaten zurückgeben, der Client iteriert.
      // Backwards-Compat: erste Chain-Position spiegeln wir in `storage_*`/
      // `upload_url` für alte Clients (die nur den ersten Kandidaten kennen).
      const chain = resolveUserCloudChain(folderId, owner);
      if (!chain || chain.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      const fileId = generateCloudFileId();
      const storageKey = generateCloudStorageKey(owner, fileId);
      const top = findTopCloudFolder(folderId, owner) || findCloudFolder(folderId, owner);
      const topId = top?.id || folderId;
      const candidates = [];
      for (const entry of chain) {
        try {
          let url;
          let bridgeToken = null;
          // Proxy-Pfad: jeder Adapter, der `downloadFile` als Helper anbietet,
          // läuft über den Server-Proxy — Klartext (für den Adapter, nicht für
          // den Server: der bekommt nur das verschlüsselte Blob aus dem Crypto-
          // Layer) fließt nie an den Browser, weil sonst Credentials (OAuth-
          // Refresh, App-Password, SSH-Key) preisgegeben würden. S3-Pfade
          // (aregoland-hetzner/custom-s3) liefern weiter presigned URLs.
          if (typeof entry.adapter.downloadFile === 'function') {
            const token = mintProxyToken({
              scope: 'user-cloud-upload',
              owner,
              folder_id: topId,
              file_id: fileId,
              storage_key: storageKey,
              provider: entry.provider,
              mime_type: mimeType,
              exp: Date.now() + 15 * 60 * 1000, // 15 min — große Uploads
            });
            url = `/user-cloud-proxy/upload?token=${encodeURIComponent(token)}`;
          } else {
            url = await entry.adapter.getUploadUrl(storageKey, mimeType);
            // 1227c: Cross-Device-Pfad. Tauri-Bridge-URL ohne weitere
            // Authentifizierung kann ein Anderes-Gerät nicht hochladen — wir
            // hängen einen kurzlebigen Bridge-Token an, der die Identität
            // des Anfragers (callerId) und das Token-Ziel an die spätere
            // /aregoland-desktop/bridge-request bindet. Der Tauri-Single-
            // Device-Pfad ignoriert das Token, der Cross-Device-Pfad
            // braucht es.
            if (entry.provider === 'aregoland-desktop') {
              bridgeToken = mintProxyToken({
                scope: 'aregoland-desktop-bridge',
                op: 'upload',
                owner_id: owner,
                storage_key: storageKey,
                mime_type: mimeType,
                requester_id: String(callerId),
                exp: Date.now() + 15 * 60 * 1000,
              });
            }
          }
          candidates.push({
            position: entry.position,
            provider: entry.provider,
            storage_key: storageKey,
            upload_url: url,
            ...(bridgeToken ? { desktop_bridge_token: bridgeToken } : {}),
          });
        } catch (urlErr) {
          console.error('[Cloud-1224b] upload-url chain-entry failed:',
            entry.provider, urlErr.message);
          // Eintrag weg lassen — Client iteriert über die restlichen.
        }
      }
      if (candidates.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'upload_url_failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        file_id: fileId,
        storage_key: storageKey,
        storage_provider: candidates[0].provider,
        upload_url: candidates[0].upload_url,
        candidates,
      }));
    } catch (err) {
      console.error('[Cloud-1222b] POST /user-cloud-file/upload-url:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upload_url_failed' }));
    }
    return;
  }

  // POST /user-cloud-file/commit — Metadaten registrieren nach erfolgreichem
  // Upload. Body: { owner, file_id, folder_id, name, mime_type, size_bytes,
  // storage_key, signature, timestamp }
  if (req.method === 'POST' && req.url === '/user-cloud-file/commit') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const fileId = String(parsed.file_id || '');
      const folderId = String(parsed.folder_id || '');
      const name = String(parsed.name || '').trim();
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const sizeBytes = Number.isFinite(parsed.size_bytes) ? Math.max(0, parseInt(parsed.size_bytes, 10)) : 0;
      const storageKey = String(parsed.storage_key || '');
      // 1224b: Provider aus der Chain, in den die Datei tatsächlich geschrieben
      // wurde. Optional — wenn leer, fällt der Server auf die erste Position
      // der Chain zurück (Backwards-Compat für alte Phase-1-Clients).
      const storageProviderRaw = parsed.storage_provider !== undefined
        ? String(parsed.storage_provider || '')
        : '';
      // 1226b: optionales Lösch-Kennzeichen (ISO-String oder leer = nicht gesetzt).
      const deletableAfter = normalizeDeletableAfter(parsed.deletable_after);
      if (deletableAfter === false) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deletable_after_invalid' }));
        return;
      }
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!fileId || !folderId || !name || !storageKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_id, folder_id, name, storage_key erforderlich' }));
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
      // 1224b: kanonische Signatur erweitert um den Provider-Slot (leere
      // Position = Server entscheidet). Pattern wie mls_epoch in 1224a.
      // 1226b: deletable_after-Slot dazu (leer = nicht gesetzt).
      const canonical = `cloud-file-commit|${owner}|${fileId}|${folderId}|${storageKey}|${storageProviderRaw}|${deletableAfter || ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Storage-Key MUSS zum Caller passen — verhindert, dass jemand sich
      // fremde Storage-Keys hereinmogelt. generateCloudStorageKey-Format
      // ist `user-cloud/<owner>/<file_id>`.
      const expectedPrefix = `user-cloud/${owner}/`;
      if (!storageKey.startsWith(expectedPrefix)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_key_owner_mismatch' }));
        return;
      }
      const folder = findCloudFolder(folderId, owner);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopCloudFolder(folderId, owner);
      // 1224b: tatsächlich verwendeter Provider gewinnt; wenn nicht in der
      // Chain enthalten ist (z.B. Chain zwischen upload-url und commit
      // geändert), trotzdem akzeptieren — wir vertrauen dem signierten
      // Caller. Wenn der Caller keinen Provider nennt, fällt der Server auf
      // die erste Chain-Position zurück.
      let storageProvider = storageProviderRaw;
      if (!storageProvider) {
        const chain = top ? resolveCloudFolderAdapterChain(db, 'user', top.id) : null;
        storageProvider = chain && chain.length ? chain[0].provider : DEFAULT_STORAGE_PROVIDER;
      }
      if (!KNOWN_STORAGE_PROVIDERS.includes(storageProvider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_provider_unknown' }));
        return;
      }
      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO user_cloud_files (id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, deletable_after)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [fileId, owner, folderId, name, mimeType, sizeBytes, storageProvider, storageKey, nowIso, deletableAfter || null],
      );
      // Aufgabe 1226a: Das Commit-Gerät hat die Datei eben hochgeladen — wenn
      // sein eigener Wolke-Modus 'storage' ist, hält es die Bytes auch lokal.
      // Im 'mirror'-Pfad weiß das Gerät zwar von der Datei, hat aber nichts
      // gecached. Standard-Annahme: Upload = lokaler Cache (das ist die echte
      // Welt; selbst Mirror-Geräte haben den Plaintext frisch). Der Client
      // kann beim Quota-Fehler nachträglich einen 'dropped'-Eintrag senden.
      upsertCloudFileReplica(fileId, owner, 'cached');
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ?`,
        [fileId],
      );
      const file = rows.length && rows[0].values.length ? cloudFileRowToPublic(rows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file }));
    } catch (err) {
      console.error('[Cloud-1222b] POST /user-cloud-file/commit:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1226a: GET /user-cloud-file/replicas?file_id=… ────────────────
  // Liste der Geräte, die die Datei aktuell real halten (Cache), inkl. Online-
  // Status. Caller muss Owner der Datei sein (Header-Auth).
  if (req.method === 'GET' && req.url.startsWith('/user-cloud-file/replicas')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const fileId = url.searchParams.get('file_id') || '';
      if (!fileId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_id erforderlich' }));
        return;
      }
      const ownerCheck = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ? LIMIT 1`,
        [String(fileId), String(callerId)],
      );
      if (!ownerCheck.length || !ownerCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const replicas = listCloudFileReplicas(String(fileId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file_id: fileId, replicas }));
    } catch (err) {
      console.error('[Cloud-1226a] GET /user-cloud-file/replicas:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1226a: POST /user-cloud-file/replica ──────────────────────────
  // Gerät meldet, dass es die Datei jetzt lokal cached hat ('cached') oder
  // sie wieder rausgeworfen hat ('dropped' — z.B. Quota voll, Nutzer hat
  // Modus auf Mirror umgestellt). Body: { owner (= caller), file_id, status }.
  // Header-Auth reicht — der Eintrag ist nicht-destruktiv und nur ein Hinweis
  // an andere Geräte, von wo sie die Datei holen könnten.
  if (req.method === 'POST' && req.url === '/user-cloud-file/replica') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const fileId = String(parsed.file_id || '');
      const status = String(parsed.status || '');
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!fileId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_id erforderlich' }));
        return;
      }
      if (status !== 'cached' && status !== 'dropped') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'status_must_be_cached_or_dropped' }));
        return;
      }
      // Datei muss dem Caller gehören — kein Bookkeeping für fremde Dateien.
      const ownerCheck = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ? LIMIT 1`,
        [fileId, owner],
      );
      if (!ownerCheck.length || !ownerCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      upsertCloudFileReplica(fileId, owner, status);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1226a] POST /user-cloud-file/replica:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1253a: POST /user-cloud-file/:id/tag — Tag setzen ─────────────
  // Body: { owner, tag, signature, timestamp }
  // Canonical: cloud-file-tag-add|<file_id>|<owner>|<tag>|<ts>
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/tag$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const tag = normalizeCloudFileTag(parsed.tag);
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!tag) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tag_invalid' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `cloud-file-tag-add|${fileId}|${owner}|${tag}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const ownerCheck = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ? LIMIT 1`,
        [String(fileId), owner],
      );
      if (!ownerCheck.length || !ownerCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      addCloudFileTagRow('user', String(fileId), tag, owner);
      const tags = listCloudFileTagsForFile('user', String(fileId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file_id: String(fileId), tags }));
    } catch (err) {
      console.error('[Cloud-1253a] POST /user-cloud-file/:id/tag:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1253a: DELETE /user-cloud-file/:id/tag/:tag — Tag entfernen ──
  // Body: { owner, signature, timestamp }
  // Canonical: cloud-file-tag-remove|<file_id>|<owner>|<tag>|<ts>
  if (req.method === 'DELETE' && /^\/user-cloud-file\/[^/]+\/tag\/.+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const segments = req.url.split('/');
      const fileId = segments[2];
      const tagRaw = decodeURIComponent(segments.slice(4).join('/'));
      const tag = normalizeCloudFileTag(tagRaw);
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!tag) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tag_invalid' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `cloud-file-tag-remove|${fileId}|${owner}|${tag}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const ownerCheck = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ? LIMIT 1`,
        [String(fileId), owner],
      );
      if (!ownerCheck.length || !ownerCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      removeCloudFileTagRow('user', String(fileId), tag);
      const tags = listCloudFileTagsForFile('user', String(fileId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file_id: String(fileId), tags }));
    } catch (err) {
      console.error('[Cloud-1253a] DELETE /user-cloud-file/:id/tag/:tag:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1254a: POST /user-cloud-file/:id/share-token ──────────────────
  // Body: { owner, ttl_ms, sender_pubkey_fingerprint?, signature, timestamp }
  // ttl_ms: erlaubte Werte 86_400_000 (1d), 604_800_000 (7d), 2_592_000_000 (30d)
  //         oder eigener Wert in [60_000, 31_536_000_000] (1 min … 365 d).
  // Canonical: cloud-share-token-create|<file_id>|<owner>|<ttl_ms>|<ts>
  // Antwort: { token, file_id, expires_at, created_at, revoked_at }
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/share-token$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const ttlMs = Number(parsed.ttl_ms);
      const fingerprint = parsed.sender_pubkey_fingerprint == null
        ? null
        : String(parsed.sender_pubkey_fingerprint).slice(0, 256);
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!Number.isFinite(ttlMs) || ttlMs < 60_000 || ttlMs > 31_536_000_000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'ttl_invalid' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `cloud-share-token-create|${fileId}|${owner}|${ttlMs}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const ownerCheck = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ? LIMIT 1`,
        [String(fileId), owner],
      );
      if (!ownerCheck.length || !ownerCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      // 32 Bytes → 43 Base64URL-Zeichen ohne Padding (192 Bit Entropie, gut
      // gegen Token-Raten auch bei mehreren Mio. parallel aktiven Links).
      const token = b64url(nodeRandomBytes(32));
      const nowMs = Date.now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + ttlMs).toISOString();
      db.run(
        `INSERT INTO user_cloud_share_tokens
           (token, file_id, sender_aregoland_id, sender_pubkey_fingerprint, created_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        [token, String(fileId), owner, fingerprint, createdAt, expiresAt],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        token,
        file_id: String(fileId),
        sender_aregoland_id: owner,
        sender_pubkey_fingerprint: fingerprint,
        created_at: createdAt,
        expires_at: expiresAt,
        revoked_at: null,
      }));
    } catch (err) {
      console.error('[Cloud-1254a] POST /user-cloud-file/:id/share-token:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1254a: GET /user-cloud-file/:id/share-tokens ──────────────────
  // Liste pro Datei. Header-Auth (`x-aregoland-id`) + Owner-Check; abgelaufene
  // bleiben in der Antwort, damit das UI ausgelaufene Links als grau anzeigen
  // kann (oder der Caller die Liste lokal filtert).
  if (req.method === 'GET' && /^\/user-cloud-file\/[^/]+\/share-tokens$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const ownerCheck = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ? LIMIT 1`,
        [String(fileId), String(callerId)],
      );
      if (!ownerCheck.length || !ownerCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const rows = db.exec(
        `SELECT token, file_id, sender_aregoland_id, sender_pubkey_fingerprint,
                created_at, expires_at, revoked_at
           FROM user_cloud_share_tokens
          WHERE file_id = ?
          ORDER BY created_at DESC`,
        [String(fileId)],
      );
      const tokens = [];
      if (rows.length) {
        for (const v of rows[0].values) {
          tokens.push({
            token: v[0],
            file_id: v[1],
            sender_aregoland_id: v[2],
            sender_pubkey_fingerprint: v[3],
            created_at: v[4],
            expires_at: v[5],
            revoked_at: v[6],
          });
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ file_id: String(fileId), tokens }));
    } catch (err) {
      console.error('[Cloud-1254a] GET /user-cloud-file/:id/share-tokens:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1254a: DELETE /share-token/:token — widerrufen ────────────────
  // Body: { owner, signature, timestamp }
  // Canonical: cloud-share-token-revoke|<token>|<owner>|<ts>
  // Idempotent: erneutes Widerrufen liefert 200 mit dem bereits gesetzten
  // revoked_at-Zeitstempel zurück (kein 404 für „schon widerrufen").
  if (req.method === 'DELETE' && /^\/share-token\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const tokenStr = decodeURIComponent(req.url.split('/')[2] || '');
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `cloud-share-token-revoke|${tokenStr}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT file_id, sender_aregoland_id, revoked_at FROM user_cloud_share_tokens WHERE token = ? LIMIT 1`,
        [tokenStr],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_not_found' }));
        return;
      }
      const [fileId, senderId, existingRevoked] = rows[0].values[0];
      if (String(senderId) !== owner) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_owner' }));
        return;
      }
      const revokedAt = existingRevoked || new Date().toISOString();
      if (!existingRevoked) {
        db.run(
          `UPDATE user_cloud_share_tokens SET revoked_at = ? WHERE token = ?`,
          [revokedAt, tokenStr],
        );
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, token: tokenStr, file_id: fileId, revoked_at: revokedAt }));
    } catch (err) {
      console.error('[Cloud-1254a] DELETE /share-token/:token:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /user-cloud-file/download-url?file_id=... — signierte Download-URL.
  // Header-Auth (siehe Sub b Auth-Konzept), kein Setz-Endpoint.
  if (req.method === 'GET' && req.url.startsWith('/user-cloud-file/download-url')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const fileId = url.searchParams.get('file_id') || '';
      if (!fileId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_id erforderlich' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), String(callerId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(rows[0].values[0]);
      // 1224c: Lesezeichen-Modus — wenn die Datei einen externen URL hat,
      // gib diese direkt zurück. Der Client öffnet sie im Browser-Tab.
      // Kein Aregoland-Decrypt, keine Storage-Hoheit.
      if (file.external_url) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          file_id: file.id,
          storage_provider: 'bookmark',
          download_url: file.external_url,
          external_url: file.external_url,
        }));
        return;
      }
      // 1224b: Adapter direkt über den in den Metadaten gespeicherten Provider
      // auflösen — kein Suchen über die ganze Chain. Die Chain darf sich
      // nach dem Upload ändern, ohne dass bestehende Dateien dadurch
      // unauffindbar werden.
      const adapter = resolveCloudFolderAdapterByProvider(
        file.folder_id, String(callerId), file.storage_provider,
      );
      if (!adapter) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      // Proxy-Pfad: jeder Adapter mit `downloadFile`-Helper läuft über den
      // Server-Proxy (kein presigned URL), damit Credentials (OAuth-Refresh,
      // App-Password, SSH-Key) nicht an den Browser gehen. Sub-d-Pattern,
      // 1224c hängt OneDrive/Drive/NextCloud auf demselben Pfad ein.
      let downloadUrl;
      let downloadBridgeToken = null;
      if (typeof adapter.downloadFile === 'function') {
        const top = findTopCloudFolder(file.folder_id, String(callerId)) || { id: file.folder_id };
        const token = mintProxyToken({
          scope: 'user-cloud-download',
          owner: String(callerId),
          folder_id: top.id,
          file_id: file.id,
          storage_key: file.storage_key,
          provider: adapter.provider,
          mime_type: file.mime_type,
          exp: Date.now() + 15 * 60 * 1000,
        });
        downloadUrl = `/user-cloud-proxy/download?token=${encodeURIComponent(token)}`;
      } else {
        downloadUrl = await adapter.getFileUrl(file.storage_key);
        // 1227c: Bridge-Token für aregoland-desktop-Downloads aus einer
        // Browser-Session des selben Nutzers (Single-Account-Cross-Device).
        if (adapter.provider === 'aregoland-desktop') {
          downloadBridgeToken = mintProxyToken({
            scope: 'aregoland-desktop-bridge',
            op: 'download',
            owner_id: String(callerId),
            storage_key: file.storage_key,
            mime_type: file.mime_type,
            requester_id: String(callerId),
            exp: Date.now() + 15 * 60 * 1000,
          });
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        ...(downloadBridgeToken ? { desktop_bridge_token: downloadBridgeToken } : {}),
        file_id: file.id,
        storage_key: file.storage_key,
        storage_provider: adapter.provider,
        download_url: downloadUrl,
      }));
    } catch (err) {
      console.error('[Cloud-1222b] GET /user-cloud-file/download-url:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'download_url_failed' }));
    }
    return;
  }

  // 1226b: PATCH /user-cloud-file/:id/deletable-after — Lösch-Kennzeichen
  // nachträglich setzen oder zurücknehmen. Body:
  //   { owner, deletable_after, signature, timestamp }
  // deletable_after === null oder '' = zurücknehmen.
  // Canonical: cloud-file-deletable-after|<file_id>|<owner>|<deletable_after>|<ts>
  if (req.method === 'PATCH' && /^\/user-cloud-file\/[^/]+\/deletable-after$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const deletableAfter = normalizeDeletableAfter(parsed.deletable_after);
      if (deletableAfter === false) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deletable_after_invalid' }));
        return;
      }
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `cloud-file-deletable-after|${fileId}|${owner}|${deletableAfter || ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const before = db.exec(
        `SELECT 1 FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      if (!before.length || !before[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      db.run(
        `UPDATE user_cloud_files SET deletable_after = ? WHERE id = ? AND owner_aregoland_id = ?`,
        [deletableAfter || null, String(fileId), owner],
      );
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const file = cloudFileRowToPublic(rows[0].values[0]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file }));
    } catch (err) {
      console.error('[Cloud-1226b] PATCH /user-cloud-file/:id/deletable-after:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /user-cloud-file/:id — Datei löschen (Storage + DB). Body:
  // { owner, signature, timestamp }
  if (req.method === 'DELETE' && /^\/user-cloud-file\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-delete|${fileId}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), String(owner)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(rows[0].values[0]);
      // 1242: Soft-Delete in den Papierkorb. Bytes bleiben beim Provider —
      // Aregoland markiert nur als gelöscht. Storage-Roundtrip läuft erst beim
      // Purge (POST /user-cloud-file/:id/purge bzw. trash/empty).
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'already_in_trash' }));
        return;
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE user_cloud_files SET deleted_at = ? WHERE id = ? AND owner_aregoland_id = ?`,
        [nowIso, String(fileId), owner],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deleted_at: nowIso }));
    } catch (err) {
      console.error('[Cloud-1222b] DELETE /user-cloud-file:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1242: Papierkorb (Card 10.16) ───────────────────────────────
  //
  // Soft-Delete-Pfad für die Nutzer-Wolke. DELETE-Endpoint oben verschiebt in
  // den Papierkorb (`deleted_at` gesetzt). Hier:
  // - GET /user-cloud-file/trash — Liste der im Papierkorb liegenden Dateien
  // - POST /user-cloud-file/:id/restore — zurückholen (`deleted_at = NULL`)
  // - POST /user-cloud-file/:id/purge — endgültig löschen (Storage + DB)
  // - POST /user-cloud-file/trash/empty — alle Trash-Einträge endgültig löschen
  //
  // Bei E2E-Tresor (Card 10.1 a) und Eigene-Infrastruktur (c) räumt erst der
  // Purge den Provider-Eintrag — Bytes bleiben bis dahin beim Provider. Bei
  // Lesezeichen-Modus (b) gibt es ohnehin keine Aregoland-Storage-Bytes; der
  // Purge entfernt nur den DB-Eintrag mit dem Link.

  // GET /user-cloud-file/trash — Liste aller Soft-Delete-Einträge des Callers.
  if (req.method === 'GET' && (req.url === '/user-cloud-file/trash' || req.url.startsWith('/user-cloud-file/trash?'))) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE owner_aregoland_id = ? AND deleted_at IS NOT NULL
           ORDER BY deleted_at DESC`,
        [String(callerId)],
      );
      const files = rows.length && rows[0].values.length
        ? rows[0].values.map(cloudFileRowToPublic)
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ owner: String(callerId), files }));
    } catch (err) {
      console.error('[Cloud-1242] GET /user-cloud-file/trash:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /user-cloud-file/:id/restore — Soft-Delete zurücknehmen.
  // Body: { owner, signature, timestamp }.
  // Canonical: cloud-file-restore|<file_id>|<owner>|<ts>.
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/restore$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-restore|${fileId}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), String(owner)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(rows[0].values[0]);
      if (!file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_in_trash' }));
        return;
      }
      // Eltern-Ordner muss noch existieren — sonst hängt die Datei in der Luft.
      const folder = findCloudFolder(file.folder_id, owner);
      if (!folder) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_gone' }));
        return;
      }
      db.run(
        `UPDATE user_cloud_files SET deleted_at = NULL WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1242] POST /user-cloud-file/:id/restore:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-file/:id/purge — endgültig löschen.
  // Body: { owner, signature, timestamp }.
  // Canonical: cloud-file-purge|<file_id>|<owner>|<ts>.
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/purge$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-purge|${fileId}|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), String(owner)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(rows[0].values[0]);
      if (!file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_in_trash' }));
        return;
      }
      // Lesezeichen-Modus (Card 10.1 b): nur DB-Eintrag weg, kein Provider-
      // Roundtrip — Aregoland hatte ohnehin nur den Link gespeichert.
      if (!file.external_url) {
        try {
          const adapter = resolveCloudFolderAdapterByProvider(
            file.folder_id, owner, file.storage_provider,
          );
          if (adapter) await adapter.deleteFile(file.storage_key);
        } catch (storageErr) {
          console.error('[Cloud-1242] Purge-Storage-Löschung fehlgeschlagen:', file.storage_key, storageErr.message);
        }
        // 1243: alle alten Versionen mit aus dem Storage räumen.
        try {
          const verRows = db.exec(
            `SELECT id, storage_provider, storage_key FROM user_cloud_file_versions WHERE file_id = ?`,
            [String(fileId)],
          );
          if (verRows.length && verRows[0].values.length) {
            for (const [, vProv, vKey] of verRows[0].values) {
              try {
                const adp = resolveCloudFolderAdapterByProvider(
                  file.folder_id, owner, String(vProv),
                );
                if (adp) await adp.deleteFile(String(vKey));
              } catch (storageErr) {
                console.error('[Cloud-1243] Purge-Versions-Storage-Löschung fehlgeschlagen:', vKey, storageErr.message);
              }
            }
          }
        } catch {}
      }
      db.run(`DELETE FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`, [String(fileId), owner]);
      try { db.run(`DELETE FROM user_cloud_file_replicas WHERE file_id = ?`, [String(fileId)]); } catch {}
      // 1243: Versions-Reihen mit weg.
      try { db.run(`DELETE FROM user_cloud_file_versions WHERE file_id = ?`, [String(fileId)]); } catch {}
      // Aufgabe 1229a: Signaturen zu dieser Datei mit weg.
      try { db.run(`DELETE FROM file_signatures WHERE owner_type = 'user' AND file_id = ? AND owner_id = ?`, [String(fileId), owner]); } catch {}
      // Aufgabe 1253a: Tag-Reihen mit weg.
      try { db.run(`DELETE FROM user_cloud_file_tags WHERE file_id = ?`, [String(fileId)]); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1242] POST /user-cloud-file/:id/purge:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-file/trash/empty — alle Trash-Einträge endgültig löschen.
  // Body: { owner, signature, timestamp }.
  // Canonical: cloud-file-trash-empty|<owner>|<ts>.
  if (req.method === 'POST' && req.url === '/user-cloud-file/trash/empty') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-trash-empty|${owner}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE owner_aregoland_id = ? AND deleted_at IS NOT NULL`,
        [String(owner)],
      );
      const files = rows.length && rows[0].values.length
        ? rows[0].values.map(cloudFileRowToPublic)
        : [];
      let purged = 0;
      for (const file of files) {
        if (!file.external_url) {
          try {
            const adapter = resolveCloudFolderAdapterByProvider(
              file.folder_id, owner, file.storage_provider,
            );
            if (adapter) await adapter.deleteFile(file.storage_key);
          } catch (storageErr) {
            console.error('[Cloud-1242] Empty-Trash-Storage-Löschung fehlgeschlagen:', file.storage_key, storageErr.message);
          }
          // 1243: Versions-Bytes mit weg.
          try {
            const verRows = db.exec(
              `SELECT id, storage_provider, storage_key FROM user_cloud_file_versions WHERE file_id = ?`,
              [file.id],
            );
            if (verRows.length && verRows[0].values.length) {
              for (const [, vProv, vKey] of verRows[0].values) {
                try {
                  const adp = resolveCloudFolderAdapterByProvider(
                    file.folder_id, owner, String(vProv),
                  );
                  if (adp) await adp.deleteFile(String(vKey));
                } catch (storageErr) {
                  console.error('[Cloud-1243] Empty-Trash-Versions-Löschung fehlgeschlagen:', vKey, storageErr.message);
                }
              }
            }
          } catch {}
        }
        db.run(`DELETE FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`, [file.id, owner]);
        try { db.run(`DELETE FROM user_cloud_file_replicas WHERE file_id = ?`, [file.id]); } catch {}
        try { db.run(`DELETE FROM user_cloud_file_versions WHERE file_id = ?`, [file.id]); } catch {}
        // Aufgabe 1253a: Tag-Reihen mit weg.
        try { db.run(`DELETE FROM user_cloud_file_tags WHERE file_id = ?`, [file.id]); } catch {}
        purged += 1;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, purged }));
    } catch (err) {
      console.error('[Cloud-1242] POST /user-cloud-file/trash/empty:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1243: Versionierung pro Wolke-Datei (Card 10.17) ─────────────
  //
  // Jede neue Version wird als eigener verschlüsselter Blob beim Provider
  // abgelegt (Storage-Key `user-cloud/<owner>/<file_id>/v-<version_id>`).
  // Beim Commit wandert die bisherige aktuelle Version in
  // `user_cloud_file_versions`, die neue ersetzt sie in `user_cloud_files`.
  // Anschließend räumt die Retention-Policy alte Versionen weg (mode='count'
  // hält die letzten N, mode='days' hält die jünger als N Tage; 'all' lässt
  // alle stehen). Storage-Roundtrip beim Wegräumen ist best-effort.
  //
  // Aras-Linie: Default `all` — der Nutzer entscheidet selbst, wann etwas
  // weg darf. Per-Datei-Override über `retention_mode`/`retention_value`.

  // GET /user-cloud-settings — Default-Retention abrufen.
  if (req.method === 'GET' && (req.url === '/user-cloud-settings' || req.url.startsWith('/user-cloud-settings?'))) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const settings = loadUserCloudSettings(String(callerId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, owner: String(callerId), ...settings }));
    } catch (err) {
      console.error('[Cloud-1243] GET /user-cloud-settings:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // PUT /user-cloud-settings — Default-Retention setzen.
  // Body: { owner, default_retention_mode, default_retention_value?, signature, timestamp }
  // Canonical: cloud-settings|<owner>|<mode>|<value ?? "">|<ts>
  if (req.method === 'PUT' && req.url === '/user-cloud-settings') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const retention = normalizeRetention(parsed.default_retention_mode, parsed.default_retention_value);
      if (retention.error) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: retention.error }));
        return;
      }
      // Bei den Settings ist NULL/'' gleichbedeutend mit „all" — wir wollen
      // keinen leeren Default-Modus. Wenn der Caller null setzt, fallen wir
      // auf 'all' zurück.
      const effMode = retention.mode || 'all';
      const effValue = retention.mode === null ? null : retention.value;
      const canonical = `cloud-settings|${owner}|${effMode}|${effValue ?? ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      saveUserCloudSettings(owner, effMode, effValue);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        owner,
        default_retention_mode: effMode,
        default_retention_value: effValue,
      }));
    } catch (err) {
      console.error('[Cloud-1243] PUT /user-cloud-settings:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /user-cloud-file/:id/versions — Versions-Liste der Datei.
  // Antwort: { ok, file_id, current, versions, retention: { mode, value, source } }
  if (req.method === 'GET' && /^\/user-cloud-file\/[^/]+\/versions$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const rows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), String(callerId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const current = cloudFileRowToPublic(rows[0].values[0]);
      const versionRows = db.exec(
        `SELECT id, file_id, storage_provider, storage_key, mime_type, size_bytes, created_at, archived_at
           FROM user_cloud_file_versions
           WHERE file_id = ? AND owner_aregoland_id = ?
           ORDER BY archived_at DESC`,
        [String(fileId), String(callerId)],
      );
      const versions = versionRows.length && versionRows[0].values.length
        ? versionRows[0].values.map((v) => ({
            id: String(v[0]),
            file_id: String(v[1]),
            storage_provider: String(v[2]),
            storage_key: String(v[3]),
            mime_type: String(v[4]),
            size_bytes: Number(v[5]) || 0,
            created_at: String(v[6]),
            archived_at: String(v[7]),
          }))
        : [];
      const retention = effectiveRetentionUser(current, String(callerId));
      const retentionSource = current.retention_mode ? 'file' : 'default';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        file_id: String(fileId),
        current,
        versions,
        retention: { ...retention, source: retentionSource },
      }));
    } catch (err) {
      console.error('[Cloud-1243] GET /user-cloud-file/:id/versions:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /user-cloud-file/:id/versions/upload-url — Upload-URL für neue Version.
  // Body: { owner, signature, timestamp }
  // Canonical: cloud-file-version-upload-url|<owner>|<file_id>|<ts>
  // Antwort: { ok, file_id, version_id, storage_key, candidates }
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/versions\/upload-url$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-version-upload-url|${owner}|${fileId}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(fileRows[0].values[0]);
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_in_trash' }));
        return;
      }
      if (file.external_url) {
        // Lesezeichen-Modus (Card 10.1 b) hat keinen Aregoland-Storage.
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bookmark_file_no_versions' }));
        return;
      }
      const chain = resolveUserCloudChain(file.folder_id, owner);
      if (!chain || chain.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      const versionId = generateCloudFileVersionId();
      const storageKey = generateCloudFileVersionStorageKey(owner, fileId, versionId);
      const top = findTopCloudFolder(file.folder_id, owner) || findCloudFolder(file.folder_id, owner);
      const topId = top?.id || file.folder_id;
      const candidates = [];
      for (const entry of chain) {
        try {
          let url;
          let bridgeToken = null;
          if (typeof entry.adapter.downloadFile === 'function') {
            const token = mintProxyToken({
              scope: 'user-cloud-upload',
              owner,
              folder_id: topId,
              file_id: fileId,
              storage_key: storageKey,
              provider: entry.provider,
              mime_type: mimeType,
              exp: Date.now() + 15 * 60 * 1000,
            });
            url = `/user-cloud-proxy/upload?token=${encodeURIComponent(token)}`;
          } else {
            url = await entry.adapter.getUploadUrl(storageKey, mimeType);
            if (entry.provider === 'aregoland-desktop') {
              bridgeToken = mintProxyToken({
                scope: 'aregoland-desktop-bridge',
                op: 'upload',
                owner_id: owner,
                storage_key: storageKey,
                mime_type: mimeType,
                requester_id: String(callerId),
                exp: Date.now() + 15 * 60 * 1000,
              });
            }
          }
          candidates.push({
            position: entry.position,
            provider: entry.provider,
            storage_key: storageKey,
            upload_url: url,
            ...(bridgeToken ? { desktop_bridge_token: bridgeToken } : {}),
          });
        } catch (urlErr) {
          console.error('[Cloud-1243] version-upload-url chain-entry failed:',
            entry.provider, urlErr.message);
        }
      }
      if (candidates.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'upload_url_failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        file_id: String(fileId),
        version_id: versionId,
        storage_key: storageKey,
        storage_provider: candidates[0].provider,
        upload_url: candidates[0].upload_url,
        candidates,
      }));
    } catch (err) {
      console.error('[Cloud-1243] POST /user-cloud-file/:id/versions/upload-url:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-file/:id/versions/commit — neue Version committen.
  // Body: { owner, version_id, storage_key, mime_type, size_bytes, storage_provider?, signature, timestamp }
  // Canonical: cloud-file-version-commit|<owner>|<file_id>|<version_id>|<storage_key>|<storage_provider ?? "">|<ts>
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/versions\/commit$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const versionId = String(parsed.version_id || '');
      const storageKey = String(parsed.storage_key || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const sizeBytes = Number.isFinite(parsed.size_bytes)
        ? Math.max(0, parseInt(parsed.size_bytes, 10)) : 0;
      const storageProviderRaw = parsed.storage_provider !== undefined
        ? String(parsed.storage_provider || '')
        : '';
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!versionId || !storageKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'version_id, storage_key erforderlich' }));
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
      const canonical = `cloud-file-version-commit|${owner}|${fileId}|${versionId}|${storageKey}|${storageProviderRaw}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Owner-Prefix-Check wie beim normalen Commit.
      const expectedPrefix = `user-cloud/${owner}/`;
      if (!storageKey.startsWith(expectedPrefix)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_key_owner_mismatch' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(fileRows[0].values[0]);
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_in_trash' }));
        return;
      }
      if (file.external_url) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bookmark_file_no_versions' }));
        return;
      }
      let storageProvider = storageProviderRaw;
      if (!storageProvider) {
        const chain = resolveUserCloudChain(file.folder_id, owner);
        storageProvider = chain && chain.length ? chain[0].provider : DEFAULT_STORAGE_PROVIDER;
      }
      if (!KNOWN_STORAGE_PROVIDERS.includes(storageProvider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_provider_unknown' }));
        return;
      }
      const nowIso = new Date().toISOString();
      // Schritt 1: bisherige aktuelle Version in die Versions-Tabelle.
      db.run(
        `INSERT INTO user_cloud_file_versions
           (id, file_id, owner_aregoland_id, storage_provider, storage_key, mime_type, size_bytes, created_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          generateCloudFileVersionId(),
          String(fileId),
          owner,
          file.storage_provider,
          file.storage_key,
          file.mime_type,
          file.size_bytes,
          file.created_at,
          nowIso,
        ],
      );
      // Schritt 2: user_cloud_files auf neue Werte.
      db.run(
        `UPDATE user_cloud_files
           SET storage_provider = ?, storage_key = ?, mime_type = ?, size_bytes = ?, created_at = ?
         WHERE id = ? AND owner_aregoland_id = ?`,
        [storageProvider, storageKey, mimeType, sizeBytes, nowIso, String(fileId), owner],
      );
      // Schritt 3: Retention-Cleanup.
      const retention = effectiveRetentionUser(file, owner);
      await applyVersionRetention(
        'user', String(fileId), owner, file.folder_id,
        retention.mode, retention.value,
        (provider) => resolveCloudFolderAdapterByProvider(file.folder_id, owner, provider),
      );
      // Schritt 4: das Commit-Gerät hält die neuen Bytes lokal frisch.
      upsertCloudFileReplica(String(fileId), owner, 'cached');
      // Antwort: aktualisierte Datei.
      const updatedRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const updated = updatedRows.length && updatedRows[0].values.length
        ? cloudFileRowToPublic(updatedRows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: updated }));
    } catch (err) {
      console.error('[Cloud-1243] POST /user-cloud-file/:id/versions/commit:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /user-cloud-file/:id/versions/:vid/restore — alte Version
  // wiederherstellen. Die bisherige aktuelle Version wandert in die Versions-
  // Tabelle, die wiederhergestellte Reihe wird gelöscht und in user_cloud_files
  // übernommen. Keine Storage-Bytes kopieren — der Server kennt den Klartext
  // nicht; die Blobs bleiben unverändert liegen.
  // Body: { owner, signature, timestamp }
  // Canonical: cloud-file-version-restore|<owner>|<file_id>|<version_id>|<ts>
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/versions\/[^/]+\/restore$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parts = req.url.split('/');
      const fileId = parts[2];
      const versionId = parts[4];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-version-restore|${owner}|${fileId}|${versionId}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(fileRows[0].values[0]);
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_in_trash' }));
        return;
      }
      const vRows = db.exec(
        `SELECT id, file_id, storage_provider, storage_key, mime_type, size_bytes, created_at, archived_at
           FROM user_cloud_file_versions
           WHERE id = ? AND file_id = ? AND owner_aregoland_id = ?`,
        [String(versionId), String(fileId), owner],
      );
      if (!vRows.length || !vRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'version_not_found' }));
        return;
      }
      const v = vRows[0].values[0];
      const vProvider = String(v[2]);
      const vKey = String(v[3]);
      const vMime = String(v[4]);
      const vSize = Number(v[5]) || 0;
      const vCreatedAt = String(v[6]);
      const nowIso = new Date().toISOString();
      // Aktuelle Werte in die Versions-Tabelle.
      db.run(
        `INSERT INTO user_cloud_file_versions
           (id, file_id, owner_aregoland_id, storage_provider, storage_key, mime_type, size_bytes, created_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          generateCloudFileVersionId(),
          String(fileId),
          owner,
          file.storage_provider,
          file.storage_key,
          file.mime_type,
          file.size_bytes,
          file.created_at,
          nowIso,
        ],
      );
      // user_cloud_files auf die wiederhergestellten Werte ziehen.
      db.run(
        `UPDATE user_cloud_files
           SET storage_provider = ?, storage_key = ?, mime_type = ?, size_bytes = ?, created_at = ?
         WHERE id = ? AND owner_aregoland_id = ?`,
        [vProvider, vKey, vMime, vSize, vCreatedAt, String(fileId), owner],
      );
      // Versions-Eintrag der wiederhergestellten löschen (sie ist jetzt die aktuelle).
      db.run(
        `DELETE FROM user_cloud_file_versions WHERE id = ? AND file_id = ? AND owner_aregoland_id = ?`,
        [String(versionId), String(fileId), owner],
      );
      // Retention-Cleanup (Restore zählt als „neue Version") — die alte aktuelle
      // ist jetzt eine archive-Reihe und kann der count-Policy zum Opfer fallen.
      const retention = effectiveRetentionUser(file, owner);
      await applyVersionRetention(
        'user', String(fileId), owner, file.folder_id,
        retention.mode, retention.value,
        (provider) => resolveCloudFolderAdapterByProvider(file.folder_id, owner, provider),
      );
      const updatedRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const updated = updatedRows.length && updatedRows[0].values.length
        ? cloudFileRowToPublic(updatedRows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: updated }));
    } catch (err) {
      console.error('[Cloud-1243] POST /user-cloud-file/:id/versions/:vid/restore:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /user-cloud-file/:id/versions/:vid — einzelne alte Version
  // endgültig löschen (Storage + DB-Reihe).
  // Body: { owner, signature, timestamp }
  // Canonical: cloud-file-version-delete|<owner>|<file_id>|<version_id>|<ts>
  if (req.method === 'DELETE' && /^\/user-cloud-file\/[^/]+\/versions\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parts = req.url.split('/');
      const fileId = parts[2];
      const versionId = parts[4];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const canonical = `cloud-file-version-delete|${owner}|${fileId}|${versionId}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const vRows = db.exec(
        `SELECT id, file_id, storage_provider, storage_key
           FROM user_cloud_file_versions
           WHERE id = ? AND file_id = ? AND owner_aregoland_id = ?`,
        [String(versionId), String(fileId), owner],
      );
      if (!vRows.length || !vRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'version_not_found' }));
        return;
      }
      const v = vRows[0].values[0];
      const vProvider = String(v[2]);
      const vKey = String(v[3]);
      // Datei-Eltern-Ordner für Adapter-Auflösung.
      const fileRows = db.exec(
        `SELECT folder_id FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      const folderId = fileRows.length && fileRows[0].values.length
        ? String(fileRows[0].values[0][0]) : null;
      const adapter = folderId ? resolveCloudFolderAdapterByProvider(folderId, owner, vProvider) : null;
      await bestEffortDeleteStorage(adapter, vKey, 'Version-Delete');
      db.run(
        `DELETE FROM user_cloud_file_versions WHERE id = ? AND file_id = ? AND owner_aregoland_id = ?`,
        [String(versionId), String(fileId), owner],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1243] DELETE /user-cloud-file/:id/versions/:vid:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // PUT /user-cloud-file/:id/retention — Per-Datei-Retention setzen oder
  // zurücknehmen. Bei Wechsel auf strengere Policy läuft sofort ein Cleanup.
  // Body: { owner, retention_mode, retention_value?, signature, timestamp }
  // Canonical: cloud-file-retention|<owner>|<file_id>|<mode ?? "">|<value ?? "">|<ts>
  if (req.method === 'PUT' && /^\/user-cloud-file\/[^/]+\/retention$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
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
      const retention = normalizeRetention(parsed.retention_mode, parsed.retention_value);
      if (retention.error) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: retention.error }));
        return;
      }
      const canonical = `cloud-file-retention|${owner}|${fileId}|${retention.mode || ''}|${retention.value ?? ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = cloudFileRowToPublic(fileRows[0].values[0]);
      db.run(
        `UPDATE user_cloud_files SET retention_mode = ?, retention_value = ?
           WHERE id = ? AND owner_aregoland_id = ?`,
        [retention.mode, retention.value === null ? null : Number(retention.value), String(fileId), owner],
      );
      // Sofort-Cleanup mit der neuen effektiven Policy.
      const eff = retention.mode
        ? { mode: retention.mode, value: retention.value }
        : effectiveRetentionUser({ retention_mode: null }, owner);
      const purgeResult = await applyVersionRetention(
        'user', String(fileId), owner, file.folder_id,
        eff.mode, eff.value,
        (provider) => resolveCloudFolderAdapterByProvider(file.folder_id, owner, provider),
      );
      const updatedRows = db.exec(
        `SELECT ${USER_CLOUD_FILE_COLUMNS}
           FROM user_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const updated = updatedRows.length && updatedRows[0].values.length
        ? cloudFileRowToPublic(updatedRows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: updated, purged: purgeResult.purged }));
    } catch (err) {
      console.error('[Cloud-1243] PUT /user-cloud-file/:id/retention:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1229a: Datei-Signaturen mit EUDI-Hash-Stub (Card 10.8) ───────
  //
  // Foundation der QES-Schicht. Nutzer kann jede Datei in seiner Wolke (oder
  // in einer Haus-Wolke, sofern Schreibrecht — client-seitige Membership-
  // Prüfung) signieren. Solange die echte EUDI-Wallet noch nicht angebunden
  // ist, signiert die Aregoland-ECDSA-Identität selbst und der Server
  // berechnet einen deterministischen Pseudo-Hash im `eudi_hash`-Feld.
  // Validator-Code (Sub b) erkennt am Status `aregoland_stub` den Wert
  // „Vorläufige Aregoland-Signatur, nicht rechtsgültig wie handschriftlich"
  // und unterscheidet ihn von „Qualifizierte Signatur (QES)" (Status `qes`,
  // kommt mit echter EUDI-Wallet-Welle).
  //
  // Canonical-Sign-String (Inhalts-Bindung):
  //   `file-sign|<owner_type>|<owner_id>|<file_id>|<signer>|<file_hash>|<signature_format>|<signed_at>`
  //
  // Sowohl die Endpoint-Auth als auch das Signatur-Blob selbst sind diese
  // eine ECDSA-Signatur — der Hash der Datei (vom Client erzeugt) ist im
  // kanonischen String enthalten und damit ans Signatur-Blob gebunden.
  // Ein Empfänger kann später Datei + Signatur unabhängig prüfen, indem er
  // den Hash neu bildet und den kanonischen String reproduziert.

  function computeFileSignatureId() {
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    return `fsig-${Buffer.from(bytes).toString('base64url')}`;
  }

  async function computeEudiHashStub(signerAregolandId, signedAtIso, fileHashB64) {
    // Deterministisch, kollisionsarm, an die drei Identitäts-Komponenten
    // gebunden. Format-Marker `aregoland-stub-v1` macht den Stub für Sub-b-
    // Validator eindeutig erkennbar — wenn die EUDI-Wallet später echte
    // Hashes liefert, ist der Marker `eudi-wallet-v1` (oder Wallet-eigene
    // Cert-Chain), und der Validator zeigt den Status „QES".
    const input = `aregoland-stub-v1|${signerAregolandId}|${signedAtIso}|${fileHashB64}`;
    const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Buffer.from(buf).toString('base64');
  }

  function fileSignatureRowToPublic(row) {
    return {
      id: row[0],
      file_id: row[1],
      owner_type: row[2],
      owner_id: row[3],
      signer_aregoland_id: row[4],
      signature_format: row[5],
      file_hash: row[6],
      signature_blob: row[7],
      eudi_hash: row[8],
      eudi_hash_status: row[9],
      signed_at: row[10],
    };
  }

  function findOwnedFileForSignature(ownerType, ownerId, fileId) {
    if (ownerType === 'user') {
      const rows = db.exec(
        `SELECT id FROM user_cloud_files WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), String(ownerId)],
      );
      return rows.length && rows[0].values.length ? { id: rows[0].values[0][0] } : null;
    }
    if (ownerType === 'space') {
      const rows = db.exec(
        `SELECT id FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(ownerId)],
      );
      return rows.length && rows[0].values.length ? { id: rows[0].values[0][0] } : null;
    }
    return null;
  }

  // POST /file-signature — neue Signatur registrieren.
  // Body: { owner_type, owner_id, file_id, signer_aregoland_id,
  //         signature_format ('pades'|'detached'), file_hash, signature, timestamp }
  // Auth: Header `x-aregoland-id` == signer_aregoland_id. ECDSA-Signatur über
  //       `file-sign|<owner_type>|<owner_id>|<file_id>|<signer>|<file_hash>|<signature_format>|<timestamp>`.
  if (req.method === 'POST' && req.url === '/file-signature') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const ownerType = String(parsed.owner_type || '');
      const ownerId = String(parsed.owner_id || '');
      const fileId = String(parsed.file_id || '');
      const signerId = String(parsed.signer_aregoland_id || '');
      const signatureFormat = String(parsed.signature_format || 'detached');
      const fileHash = String(parsed.file_hash || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (ownerType !== 'user' && ownerType !== 'space') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_type_invalid' }));
        return;
      }
      if (signatureFormat !== 'pades' && signatureFormat !== 'detached') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_format_invalid' }));
        return;
      }
      if (!ownerId || !fileId || !signerId || !fileHash) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'fields_required' }));
        return;
      }
      if (signerId !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signer_mismatch' }));
        return;
      }
      // Für Nutzer-Wolke: signer muss Eigentümer sein. Für Haus-Wolke: die
      // Membership/Schreibberechtigung wird client-seitig erzwungen (siehe
      // Haus-Wolke-Helpers, Card 6.74) — der Server prüft hier nur, dass
      // die Datei zur angegebenen Haus-Wolke gehört.
      if (ownerType === 'user' && signerId !== ownerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'user_owner_must_sign' }));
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
      const target = findOwnedFileForSignature(ownerType, ownerId, fileId);
      if (!target) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const canonical = `file-sign|${ownerType}|${ownerId}|${fileId}|${signerId}|${fileHash}|${signatureFormat}|${timestamp}`;
      const ok = await verifyEcdsaSignature(signerId, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const id = computeFileSignatureId();
      const signedAtIso = new Date(timestamp).toISOString();
      const eudiHash = await computeEudiHashStub(signerId, signedAtIso, fileHash);
      const eudiHashStatus = 'aregoland_stub';
      db.run(
        `INSERT INTO file_signatures
          (id, file_id, owner_type, owner_id, signer_aregoland_id,
           signature_format, file_hash, signature_blob, eudi_hash,
           eudi_hash_status, signed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, fileId, ownerType, ownerId, signerId,
         signatureFormat, fileHash, String(signature), eudiHash,
         eudiHashStatus, signedAtIso],
      );
      const rows = db.exec(
        `SELECT id, file_id, owner_type, owner_id, signer_aregoland_id,
                signature_format, file_hash, signature_blob, eudi_hash,
                eudi_hash_status, signed_at
           FROM file_signatures WHERE id = ?`,
        [id],
      );
      const sig = fileSignatureRowToPublic(rows[0].values[0]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, signature: sig }));
    } catch (err) {
      console.error('[Cloud-1229a] POST /file-signature:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /file-signature?owner_type=...&owner_id=...&file_id=...
  // Auth: nur `x-aregoland-id`-Header (nicht-destruktiv, Signaturen sind
  // bewusst öffentlich pro Datei sichtbar — wer die Datei lesen darf, sieht
  // ihre Signaturen).
  if (req.method === 'GET' && req.url.startsWith('/file-signature?')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const ownerType = String(url.searchParams.get('owner_type') || '');
      const ownerId = String(url.searchParams.get('owner_id') || '');
      const fileId = String(url.searchParams.get('file_id') || '');
      if ((ownerType !== 'user' && ownerType !== 'space') || !ownerId || !fileId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'fields_required' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, file_id, owner_type, owner_id, signer_aregoland_id,
                signature_format, file_hash, signature_blob, eudi_hash,
                eudi_hash_status, signed_at
           FROM file_signatures
          WHERE owner_type = ? AND owner_id = ? AND file_id = ?
          ORDER BY signed_at DESC`,
        [ownerType, ownerId, fileId],
      );
      const signatures = rows.length && rows[0].values.length
        ? rows[0].values.map(fileSignatureRowToPublic)
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, signatures }));
    } catch (err) {
      console.error('[Cloud-1229a] GET /file-signature:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /file-signature/:id — Signatur entfernen.
  // Nur der ursprüngliche Signierer darf löschen — Eigentümer einer Datei
  // kann nicht stillschweigend fremde Signaturen tilgen.
  // Body: { signer_aregoland_id, signature, timestamp }
  // Canonical: `file-signature-delete|<id>|<signer>|<ts>`
  if (req.method === 'DELETE' && req.url.startsWith('/file-signature/')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const id = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const signerId = String(parsed.signer_aregoland_id || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!signerId || signerId !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signer_mismatch' }));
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
      const canonical = `file-signature-delete|${id}|${signerId}|${timestamp}`;
      const ok = await verifyEcdsaSignature(signerId, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT signer_aregoland_id FROM file_signatures WHERE id = ?`,
        [String(id)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_not_found' }));
        return;
      }
      if (String(rows[0].values[0][0]) !== signerId) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'only_signer_may_delete' }));
        return;
      }
      db.run(`DELETE FROM file_signatures WHERE id = ?`, [String(id)]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Cloud-1229a] DELETE /file-signature:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /file-signature/:id/blob — Detached-Signatur als .sig-JSON-Datei.
  // Empfänger einer Datei kann sie zusammen mit dem Original lokal ablegen
  // und unabhängig vom Aregoland-Server prüfen (Validator-Sub b).
  // Auth: `x-aregoland-id`-Header — wie GET-Liste, Signaturen sind sichtbar.
  if (req.method === 'GET' && req.url.startsWith('/file-signature/') && req.url.endsWith('/blob')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const id = req.url.split('/')[2];
      const rows = db.exec(
        `SELECT id, file_id, owner_type, owner_id, signer_aregoland_id,
                signature_format, file_hash, signature_blob, eudi_hash,
                eudi_hash_status, signed_at
           FROM file_signatures WHERE id = ?`,
        [String(id)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_not_found' }));
        return;
      }
      const sig = fileSignatureRowToPublic(rows[0].values[0]);
      // 1248b: Signierer-Public-Key (JWK) wird mit eingebettet, damit die
      // öffentliche Verifier-Seite (aregoland.eu/signatur-pruefen) komplett
      // ohne Aregoland-API-Zugriff prüfen kann. JOIN auf user_directory —
      // fehlt der Eintrag, ist das Feld `null` und der Verifier weist die
      // Datei zurück mit „Public Key fehlt".
      let signerPublicKeyJwk = null;
      try {
        const keyRows = db.exec(
          `SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`,
          [String(sig.signer_aregoland_id)],
        );
        if (keyRows.length && keyRows[0].values.length && keyRows[0].values[0][0]) {
          signerPublicKeyJwk = JSON.parse(keyRows[0].values[0][0]);
        }
      } catch {
        signerPublicKeyJwk = null;
      }
      // Detached-.sig-Format (JSON, selbstbeschreibend). Format-Marker
      // `aregoland-detached-sig/v1` macht das Format für Validator und für
      // Empfänger ohne Aregoland-Account (Sub b, Verifier-Seite) erkennbar.
      const blob = {
        format: 'aregoland-detached-sig/v1',
        signature_id: sig.id,
        file_id: sig.file_id,
        owner_type: sig.owner_type,
        owner_id: sig.owner_id,
        signer_aregoland_id: sig.signer_aregoland_id,
        signer_public_key_jwk: signerPublicKeyJwk,
        signature_format: sig.signature_format,
        file_hash: sig.file_hash,
        signature_blob: sig.signature_blob,
        eudi_hash: sig.eudi_hash,
        eudi_hash_status: sig.eudi_hash_status,
        signed_at: sig.signed_at,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(blob, null, 2));
    } catch (err) {
      console.error('[Cloud-1229a] GET /file-signature/:id/blob:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1222d: Haus-Wolke (Card 6.74 / 10.7, Phase 1) ────────────────
  //
  // Parallele Endpoints zur Nutzer-Wolke. Owner ist hier der Space, nicht ein
  // Nutzer. Auth-Modell:
  // - `x-aregoland-id`-Header identifiziert den Aufrufer.
  // - Setz-Endpoints (POST/PATCH/DELETE) tragen eine ECDSA-Signatur über
  //   einen kanonischen String wie `space-cloud-folder-create|<space_id>|
  //   <actor>|<name>|<parent>|<ts>`. Skew ±60 s.
  // - Rollen-/Mitglieder-Filter (wer darf lesen / schreiben / löschen) läuft
  //   client-seitig in `SpacesScreen.tsx`. Der Server speichert keine
  //   Space-Membership (Mitglieder leben in MLS-Group-State / WS-Sync).
  //   Schutz gegen fremde-Space-Einschleusen: `storage_key` muss Präfix
  //   `space-cloud/<space_id>/` haben — identisch zum user-cloud-Pattern.
  //
  if (req.method === 'GET' && (req.url === '/space-cloud-folder' || req.url.startsWith('/space-cloud-folder?'))) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id') || '';
      const parentRaw = url.searchParams.get('parent');
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const isTop = !parentRaw || parentRaw === 'null';
      let rows;
      if (isTop) {
        rows = db.exec(
          `SELECT id, owner_space_id, parent_folder_id, name, created_by_aregoland_id, created_at, updated_at
             FROM space_cloud_folders WHERE owner_space_id = ? AND parent_folder_id IS NULL
             ORDER BY name ASC`,
          [String(spaceId)],
        );
      } else {
        rows = db.exec(
          `SELECT id, owner_space_id, parent_folder_id, name, created_by_aregoland_id, created_at, updated_at
             FROM space_cloud_folders WHERE owner_space_id = ? AND parent_folder_id = ?
             ORDER BY name ASC`,
          [String(spaceId), String(parentRaw)],
        );
      }
      const folders = rows.length && rows[0].values.length
        ? rows[0].values.map(spaceCloudFolderRowToPublic)
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ folders, space_id: String(spaceId), parent_folder_id: isTop ? null : String(parentRaw) }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] GET /space-cloud-folder:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /space-cloud-folder — Ordner anlegen. Body:
  // { space_id, name, parent_folder_id?, created_by, signature, timestamp }
  if (req.method === 'POST' && req.url === '/space-cloud-folder') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const name = String(parsed.name || '').trim();
      const parentFolderIdRaw = parsed.parent_folder_id;
      const parentFolderId = parentFolderIdRaw ? String(parentFolderIdRaw) : null;
      const createdBy = String(parsed.created_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId || !name) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id und name erforderlich' }));
        return;
      }
      if (!createdBy || createdBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'created_by_mismatch' }));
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
      const canonical = `space-cloud-folder-create|${spaceId}|${createdBy}|${name}|${parentFolderId ?? ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(createdBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      if (parentFolderId) {
        const parent = findSpaceCloudFolder(parentFolderId, spaceId);
        if (!parent) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'parent_folder_not_found' }));
          return;
        }
      }
      const id = generateSpaceCloudFolderId();
      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO space_cloud_folders (id, owner_space_id, parent_folder_id, name, created_by_aregoland_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, spaceId, parentFolderId, name, createdBy, nowIso, nowIso],
      );
      const folder = findSpaceCloudFolder(id, spaceId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, folder }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] POST /space-cloud-folder:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // PATCH /space-cloud-folder/:id — umbenennen oder verschieben. Body:
  // { space_id, name?, parent_folder_id?, updated_by, signature, timestamp }
  if (req.method === 'PATCH' && /^\/space-cloud-folder\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const nameRaw = parsed.name === undefined ? null : String(parsed.name).trim();
      const parentRaw = parsed.parent_folder_id === undefined ? undefined : parsed.parent_folder_id;
      const updatedBy = String(parsed.updated_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!updatedBy || updatedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'updated_by_mismatch' }));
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
      const newParentField = parentRaw === undefined ? '' : (parentRaw === null ? '' : String(parentRaw));
      const canonical = `space-cloud-folder-update|${spaceId}|${folderId}|${updatedBy}|${nameRaw ?? ''}|${newParentField}|${timestamp}`;
      const ok = await verifyEcdsaSignature(updatedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const existing = findSpaceCloudFolder(folderId, spaceId);
      if (!existing) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const newName = nameRaw === null ? existing.name : nameRaw;
      let newParent = existing.parent_folder_id;
      if (parentRaw !== undefined) {
        newParent = parentRaw === null ? null : String(parentRaw);
        if (newParent) {
          if (newParent === folderId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'cannot_move_into_self' }));
            return;
          }
          const newParentFolder = findSpaceCloudFolder(newParent, spaceId);
          if (!newParentFolder) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'new_parent_not_found' }));
            return;
          }
          let cursor = newParentFolder;
          let safety = 64;
          while (cursor && cursor.parent_folder_id && safety-- > 0) {
            if (cursor.parent_folder_id === folderId) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'cycle_detected' }));
              return;
            }
            cursor = findSpaceCloudFolder(cursor.parent_folder_id, spaceId);
          }
        }
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE space_cloud_folders SET name = ?, parent_folder_id = ?, updated_at = ? WHERE id = ? AND owner_space_id = ?`,
        [newName, newParent, nowIso, folderId, spaceId],
      );
      const folder = findSpaceCloudFolder(folderId, spaceId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, folder }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] PATCH /space-cloud-folder:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /space-cloud-folder/:id — kaskadierende Löschung. Body:
  // { space_id, deleted_by, signature, timestamp }
  if (req.method === 'DELETE' && /^\/space-cloud-folder\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const deletedBy = String(parsed.deleted_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!deletedBy || deletedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deleted_by_mismatch' }));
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
      const canonical = `space-cloud-folder-delete|${spaceId}|${folderId}|${deletedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(deletedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const { folders, files } = await collectSpaceCloudFolderSubtree(folderId, spaceId);
      // 1224b: Lösch-Adapter pro Datei aus dem in den Metadaten hinterlegten
      // Provider — Chain-Reorder darf den Lösch-Pfad nicht ins Leere zeigen.
      for (const file of files) {
        try {
          const adapter = resolveSpaceCloudAdapterByProvider(
            spaceId, file.folder_id, file.storage_provider,
          );
          if (adapter) await adapter.deleteFile(file.storage_key);
        } catch (storageErr) {
          console.error('[SpaceCloud-1222d] Storage-Löschung fehlgeschlagen:', file.storage_key, storageErr.message);
        }
        // 1243: alle alten Versionen aus dem Storage.
        try {
          const verRows = db.exec(
            `SELECT id, storage_provider, storage_key FROM space_cloud_file_versions WHERE file_id = ?`,
            [file.id],
          );
          if (verRows.length && verRows[0].values.length) {
            for (const [, vProv, vKey] of verRows[0].values) {
              try {
                const adp = resolveSpaceCloudAdapterByProvider(
                  spaceId, file.folder_id, String(vProv),
                );
                if (adp) await adp.deleteFile(String(vKey));
              } catch (storageErr) {
                console.error('[SpaceCloud-1243] Versions-Storage-Löschung fehlgeschlagen:', vKey, storageErr.message);
              }
            }
          }
        } catch {}
      }
      for (const file of files) {
        db.run(`DELETE FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`, [file.id, spaceId]);
        // Aufgabe 1229a: Signaturen zu dieser Datei mit weg.
        try { db.run(`DELETE FROM file_signatures WHERE owner_type = 'space' AND file_id = ? AND owner_id = ?`, [file.id, spaceId]); } catch {}
        // 1243: Versions-Reihen mit weg.
        try { db.run(`DELETE FROM space_cloud_file_versions WHERE file_id = ?`, [file.id]); } catch {}
        // 1253a: Tag-Reihen mit weg.
        try { db.run(`DELETE FROM space_cloud_file_tags WHERE file_id = ?`, [file.id]); } catch {}
      }
      for (const f of folders) {
        db.run(`DELETE FROM space_cloud_folders WHERE id = ? AND owner_space_id = ?`, [f.id, spaceId]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        deleted_folders: folders.length,
        deleted_files: files.length,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] DELETE /space-cloud-folder:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1224b: Provider-Chain pro Haus-Top-Ordner (Card 10.2) ────────
  //
  // GET /space-cloud-folder/:id/providers?space_id=... — Chain für den Top-
  // Ordner (Unterordner werden auf den Top-Vorfahren aufgelöst). Ohne Chain-
  // Eintrag fällt der Resolver auf das Haus-Binding aus Sub e zurück.
  if (req.method === 'GET' && /^\/space-cloud-folder\/[^/]+\/providers\b/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId || typeof callerId !== 'string') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const folderId = url.pathname.split('/')[2];
      const spaceId = url.searchParams.get('space_id') || '';
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopSpaceCloudFolder(folderId, spaceId) || folder;
      const chain = resolveCloudFolderAdapterChain(db, 'space', top.id, { spaceId });
      const providers = chain.map((c) => ({
        position: c.position,
        provider: c.provider,
        config: c.publicConfig ?? c.config,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        folder_id: top.id,
        space_id: spaceId,
        providers,
        accepted_providers: ACCEPTED_STORAGE_PROVIDERS,
        known_providers: KNOWN_STORAGE_PROVIDERS,
        default_provider: DEFAULT_STORAGE_PROVIDER,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1224b] GET /space-cloud-folder/:id/providers:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // PUT /space-cloud-folder/:id/providers — komplette Chain ersetzen. Body:
  // { space_id, providers, updated_by, signature, timestamp }
  // Kanonische Signatur: `space-cloud-folder-providers|<space_id>|<top_id>|<updated_by>|<provider_csv>|<ts>`
  if (req.method === 'PUT' && /^\/space-cloud-folder\/[^/]+\/providers$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const folderId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const providers = Array.isArray(parsed.providers) ? parsed.providers : null;
      const updatedBy = String(parsed.updated_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!updatedBy || updatedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'updated_by_mismatch' }));
        return;
      }
      if (!Array.isArray(providers) || providers.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'providers_required' }));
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
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopSpaceCloudFolder(folderId, spaceId) || folder;

      const sanitized = [];
      for (let i = 0; i < providers.length; i++) {
        const entry = providers[i];
        const prov = String(entry?.provider || '');
        if (!ACCEPTED_STORAGE_PROVIDERS.includes(prov)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'provider_not_accepted',
            position: i,
            provider: prov,
            accepted: ACCEPTED_STORAGE_PROVIDERS,
          }));
          return;
        }
        const cfg = (entry?.config && typeof entry.config === 'object') ? entry.config : {};
        const cfgJson = prov === 'aregoland-hetzner' ? '{}' : JSON.stringify(cfg);
        sanitized.push({ position: i, provider: prov, configJson: cfgJson });
      }

      const providerCsv = sanitized.map((s) => s.provider).join(',');
      const canonical = `space-cloud-folder-providers|${spaceId}|${top.id}|${updatedBy}|${providerCsv}|${timestamp}`;
      const ok = await verifyEcdsaSignature(updatedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }

      // 1224d: Configs für Cred-Provider verschlüsseln (AES-256-GCM mit
      // CREDENTIAL_KEY) — Resolver entschlüsselt transparent beim Lesen.
      db.run(`DELETE FROM space_cloud_folder_providers WHERE folder_id = ?`, [top.id]);
      for (const s of sanitized) {
        const stored = maybeEncryptConfigJson(s.provider, s.configJson);
        db.run(
          `INSERT INTO space_cloud_folder_providers (folder_id, position, provider, config) VALUES (?, ?, ?, ?)`,
          [top.id, s.position, s.provider, stored],
        );
      }

      const chain = resolveCloudFolderAdapterChain(db, 'space', top.id, { spaceId });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        folder_id: top.id,
        space_id: spaceId,
        providers: chain.map((c) => ({ position: c.position, provider: c.provider, config: c.publicConfig ?? c.config })),
      }));
    } catch (err) {
      console.error('[SpaceCloud-1224b] PUT /space-cloud-folder/:id/providers:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-cloud-file?space_id=...&folder_id=...[&tag=...] — Datei-Liste in Ordner.
  // 1253a: optionaler `tag`-Filter — nur Dateien mit gesetztem Tag.
  if (req.method === 'GET' && req.url.startsWith('/space-cloud-file?')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id') || '';
      const folderId = url.searchParams.get('folder_id') || '';
      const tagFilterRaw = url.searchParams.get('tag');
      const tagFilter = tagFilterRaw == null ? null : normalizeCloudFileTag(tagFilterRaw);
      if (!spaceId || !folderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id und folder_id erforderlich' }));
        return;
      }
      if (tagFilterRaw != null && !tagFilter) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tag_invalid' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const sqlBase = `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE owner_space_id = ? AND folder_id = ?
             AND deleted_at IS NULL`;
      const rows = tagFilter
        ? db.exec(
            `${sqlBase}
               AND id IN (SELECT file_id FROM space_cloud_file_tags WHERE tag = ?)
             ORDER BY created_at DESC`,
            [String(spaceId), String(folderId), tagFilter],
          )
        : db.exec(
            `${sqlBase}
             ORDER BY created_at DESC`,
            [String(spaceId), String(folderId)],
          );
      const files = rows.length && rows[0].values.length
        ? rows[0].values.map(spaceCloudFileRowToPublic)
        : [];
      attachTagsToCloudFiles('space', files);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ space_id: String(spaceId), folder_id: String(folderId), files }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] GET /space-cloud-file:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── Aufgabe 1224d: Haus-Wolke Proxy für WebDAV/SFTP ────────────────────
  // Spiegel der Nutzer-Wolke-Proxy-Endpoints; Member-Authentifizierung läuft
  // hier indirekt über das Token (Token mintet nur der Server nach
  // erfolgter Rolle-Prüfung im upload-url/download-url-Pfad).
  if (req.method === 'PUT' && req.url.startsWith('/space-cloud-proxy/upload')) {
    try {
      const url = new URL(req.url, 'http://x');
      const token = url.searchParams.get('token') || '';
      const payload = verifyProxyToken(token);
      if (!payload || payload.scope !== 'space-cloud-upload') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      if (Date.now() > Number(payload.exp || 0)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_expired' }));
        return;
      }
      const chain = resolveCloudFolderAdapterChain(db, 'space', String(payload.folder_id), {
        spaceId: String(payload.space_id),
      });
      const entry = chain.find((c) => c.provider === payload.provider);
      if (!entry) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'provider_removed' }));
        return;
      }
      const body = await readBodyBuffer(req);
      const contentType = req.headers['content-type'] || 'application/octet-stream';
      await entry.adapter.uploadFile(String(payload.storage_key), body, contentType);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[SpaceCloud-1224d] PUT /space-cloud-proxy/upload:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upload_failed', detail: String(err?.message || err) }));
    }
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/space-cloud-proxy/download')) {
    try {
      const url = new URL(req.url, 'http://x');
      const token = url.searchParams.get('token') || '';
      const payload = verifyProxyToken(token);
      if (!payload || payload.scope !== 'space-cloud-download') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      if (Date.now() > Number(payload.exp || 0)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_expired' }));
        return;
      }
      const chain = resolveCloudFolderAdapterChain(db, 'space', String(payload.folder_id), {
        spaceId: String(payload.space_id),
      });
      const entry = chain.find((c) => c.provider === payload.provider);
      if (!entry || typeof entry.adapter.downloadFile !== 'function') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_no_download_pipe' }));
        return;
      }
      const buf = await entry.adapter.downloadFile(String(payload.storage_key));
      res.writeHead(200, {
        'Content-Type': String(payload.mime_type || 'application/octet-stream'),
        'Content-Length': buf.length,
      });
      res.end(buf);
    } catch (err) {
      console.error('[SpaceCloud-1224d] GET /space-cloud-proxy/download:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'download_failed', detail: String(err?.message || err) }));
    }
    return;
  }

  // POST /space-cloud-file/upload-url — signierte Upload-URL beim
  // Haus-Storage-Provider. Body:
  // { space_id, folder_id, mime_type?, requested_by, signature, timestamp }
  if (req.method === 'POST' && req.url === '/space-cloud-file/upload-url') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const folderId = String(parsed.folder_id || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const requestedBy = String(parsed.requested_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId || !folderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id und folder_id erforderlich' }));
        return;
      }
      if (!requestedBy || requestedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requested_by_mismatch' }));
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
      const canonical = `space-cloud-file-upload-url|${spaceId}|${folderId}|${requestedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(requestedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      // 1224b: Chain pro Top-Ordner. Ohne Per-Ordner-Eintrag fällt der
      // Resolver auf das Haus-Binding aus Sub e zurück.
      const top = findTopSpaceCloudFolder(folderId, spaceId) || folder;
      const chain = resolveSpaceCloudChain(spaceId, top.id);
      if (!chain || chain.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      const fileId = generateSpaceCloudFileId();
      const storageKey = generateSpaceCloudStorageKey(spaceId, fileId);
      const candidates = [];
      for (const entry of chain) {
        try {
          let url;
          let bridgeToken = null;
          // 1224c: Proxy-Pfad — alle Adapter mit `downloadFile`-Helper laufen
          // über den Server-Proxy (kein presigned URL). Symmetrisch zur
          // Nutzer-Wolke; deckt webdav/sftp und künftige OneDrive/Drive-
          // Anbindung an die Haus-Wolke ab, ohne separate Branches.
          if (typeof entry.adapter.downloadFile === 'function') {
            const token = mintProxyToken({
              scope: 'space-cloud-upload',
              space_id: spaceId,
              folder_id: top.id,
              file_id: fileId,
              storage_key: storageKey,
              provider: entry.provider,
              mime_type: mimeType,
              exp: Date.now() + 15 * 60 * 1000,
            });
            url = `/space-cloud-proxy/upload?token=${encodeURIComponent(token)}`;
          } else {
            url = await entry.adapter.getUploadUrl(storageKey, mimeType);
            // 1227c: Cross-Device-Bridge-Token für die Haus-Wolke.
            // `config.owner_aregoland_id` zeigt auf den Storage-Eigentümer
            // (typisch der Verwalter, der die Chain gesetzt hat). Wenn er
            // im Eintrag fehlt, fallen wir auf den Aufrufer zurück — sodass
            // der Self-Hosting-Fall (Verwalter ruft selbst auf) ohne extra
            // Setup funktioniert.
            if (entry.provider === 'aregoland-desktop') {
              const cfg = entry.config || {};
              const ownerId = String(cfg.owner_aregoland_id || callerId);
              bridgeToken = mintProxyToken({
                scope: 'aregoland-desktop-bridge',
                op: 'upload',
                owner_id: ownerId,
                storage_key: storageKey,
                mime_type: mimeType,
                requester_id: String(callerId),
                exp: Date.now() + 15 * 60 * 1000,
              });
            }
          }
          candidates.push({
            position: entry.position,
            provider: entry.provider,
            storage_key: storageKey,
            upload_url: url,
            ...(bridgeToken ? { desktop_bridge_token: bridgeToken } : {}),
          });
        } catch (urlErr) {
          console.error('[SpaceCloud-1224b] upload-url chain-entry failed:',
            entry.provider, urlErr.message);
        }
      }
      if (candidates.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'upload_url_failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        file_id: fileId,
        storage_key: storageKey,
        storage_provider: candidates[0].provider,
        upload_url: candidates[0].upload_url,
        candidates,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] POST /space-cloud-file/upload-url:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upload_url_failed' }));
    }
    return;
  }

  // POST /space-cloud-file/commit — Datei-Metadaten registrieren nach
  // erfolgreichem Upload. Body: { space_id, file_id, folder_id, name,
  // mime_type, size_bytes, storage_key, committed_by, signature, timestamp }
  if (req.method === 'POST' && req.url === '/space-cloud-file/commit') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const fileId = String(parsed.file_id || '');
      const folderId = String(parsed.folder_id || '');
      const name = String(parsed.name || '').trim();
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const sizeBytes = Number.isFinite(parsed.size_bytes) ? Math.max(0, parseInt(parsed.size_bytes, 10)) : 0;
      const storageKey = String(parsed.storage_key || '');
      const committedBy = String(parsed.committed_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      // 1224a: optionale MLS-Epoch — wenn gesetzt, ist der Datei-Inhalt mit
      // dem MLS-Exporter-Schlüssel dieser Epoche verschlüsselt.
      const mlsEpochRaw = parsed.mls_epoch;
      const mlsEpoch = (mlsEpochRaw === null || mlsEpochRaw === undefined || mlsEpochRaw === '')
        ? null
        : (Number.isFinite(Number(mlsEpochRaw)) ? Math.max(0, Math.trunc(Number(mlsEpochRaw))) : null);
      const mlsEpochCanon = mlsEpoch === null ? '' : String(mlsEpoch);
      // 1224b: tatsächlich verwendeter Provider aus der Chain.
      const storageProviderRaw = parsed.storage_provider !== undefined
        ? String(parsed.storage_provider || '')
        : '';
      // 1226b: optionales Lösch-Kennzeichen.
      const deletableAfter = normalizeDeletableAfter(parsed.deletable_after);
      if (deletableAfter === false) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deletable_after_invalid' }));
        return;
      }
      if (!spaceId || !fileId || !folderId || !name || !storageKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, file_id, folder_id, name, storage_key erforderlich' }));
        return;
      }
      if (!committedBy || committedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'committed_by_mismatch' }));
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
      // 1224b: kanonische Signatur um Provider-Slot ergänzt (analog 1224a-Pattern).
      // 1226b: deletable_after-Slot am Ende dazu.
      const canonical = `space-cloud-file-commit|${spaceId}|${committedBy}|${fileId}|${folderId}|${storageKey}|${mlsEpochCanon}|${storageProviderRaw}|${deletableAfter || ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(committedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const expectedPrefix = `space-cloud/${spaceId}/`;
      if (!storageKey.startsWith(expectedPrefix)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_key_space_mismatch' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      // 1224b: Provider aus Body gewinnt; Fallback auf erste Chain-Position.
      let storageProvider = storageProviderRaw;
      if (!storageProvider) {
        const topFolder = findTopSpaceCloudFolder(folderId, spaceId) || folder;
        const chain = resolveSpaceCloudChain(spaceId, topFolder.id);
        storageProvider = chain && chain.length ? chain[0].provider : DEFAULT_STORAGE_PROVIDER;
      }
      if (!KNOWN_STORAGE_PROVIDERS.includes(storageProvider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_provider_unknown' }));
        return;
      }
      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO space_cloud_files (id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [fileId, spaceId, folderId, name, mimeType, sizeBytes, storageProvider, storageKey, committedBy, nowIso, mlsEpoch, deletableAfter || null],
      );
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ?`,
        [fileId],
      );
      const file = rows.length && rows[0].values.length ? spaceCloudFileRowToPublic(rows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] POST /space-cloud-file/commit:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1253a: POST /space-cloud-file/:id/tag — Tag setzen ────────────
  // Body: { space_id, tagged_by, tag, signature, timestamp }
  // Canonical: space-cloud-file-tag-add|<space_id>|<file_id>|<tagged_by>|<tag>|<ts>
  if (req.method === 'POST' && /^\/space-cloud-file\/[^/]+\/tag$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const taggedBy = String(parsed.tagged_by || '');
      const tag = normalizeCloudFileTag(parsed.tag);
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!taggedBy || taggedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tagged_by_mismatch' }));
        return;
      }
      if (!tag) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tag_invalid' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `space-cloud-file-tag-add|${spaceId}|${fileId}|${taggedBy}|${tag}|${timestamp}`;
      const ok = await verifyEcdsaSignature(taggedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileCheck = db.exec(
        `SELECT 1 FROM space_cloud_files WHERE id = ? AND owner_space_id = ? LIMIT 1`,
        [String(fileId), spaceId],
      );
      if (!fileCheck.length || !fileCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      addCloudFileTagRow('space', String(fileId), tag, taggedBy);
      const tags = listCloudFileTagsForFile('space', String(fileId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file_id: String(fileId), tags }));
    } catch (err) {
      console.error('[SpaceCloud-1253a] POST /space-cloud-file/:id/tag:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1253a: DELETE /space-cloud-file/:id/tag/:tag — Tag entfernen ─
  // Body: { space_id, tagged_by, signature, timestamp }
  // Canonical: space-cloud-file-tag-remove|<space_id>|<file_id>|<tagged_by>|<tag>|<ts>
  if (req.method === 'DELETE' && /^\/space-cloud-file\/[^/]+\/tag\/.+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const segments = req.url.split('/');
      const fileId = segments[2];
      const tagRaw = decodeURIComponent(segments.slice(4).join('/'));
      const tag = normalizeCloudFileTag(tagRaw);
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const taggedBy = String(parsed.tagged_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!taggedBy || taggedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tagged_by_mismatch' }));
        return;
      }
      if (!tag) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tag_invalid' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `space-cloud-file-tag-remove|${spaceId}|${fileId}|${taggedBy}|${tag}|${timestamp}`;
      const ok = await verifyEcdsaSignature(taggedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileCheck = db.exec(
        `SELECT 1 FROM space_cloud_files WHERE id = ? AND owner_space_id = ? LIMIT 1`,
        [String(fileId), spaceId],
      );
      if (!fileCheck.length || !fileCheck[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      removeCloudFileTagRow('space', String(fileId), tag);
      const tags = listCloudFileTagsForFile('space', String(fileId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file_id: String(fileId), tags }));
    } catch (err) {
      console.error('[SpaceCloud-1253a] DELETE /space-cloud-file/:id/tag/:tag:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── 1226b: Cross-Owner-Kopie Haus → Nutzer (Card 6.74 / 10.7) ───────────
  //
  // Sender (Haus-Mitglied mit Schreibrecht) lädt eine Datei zweimal hoch:
  //   * SCv1-Blob für die Haus-Wolke (MLS-Exporter-Wrap, vorhandener Pfad)
  //   * PWCv1-Blob für die Nutzer-Wolke des Adressaten (ECIES-ECDH-AES-GCM
  //     mit dem Public-Key des Patienten — siehe cross-owner-crypto.ts).
  //
  // Server sieht in beiden Fällen nur Daten-Brei; die Verschlüsselung läuft
  // client-seitig. Dieser Endpoint stellt nur die Upload-URLs bereit und
  // reserviert die zwei File-IDs + Storage-Keys atomar.
  //
  // POST /space-cloud-file/cross-owner/upload-urls — Body:
  //   { space_id, folder_id, requested_by, recipient_aregoland_id,
  //     mime_type?, signature, timestamp }
  //
  // Canonical:
  //   space-cloud-file-cross-owner-upload-urls|<space_id>|<folder_id>
  //     |<requested_by>|<recipient>|<ts>
  if (req.method === 'POST' && req.url === '/space-cloud-file/cross-owner/upload-urls') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const folderId = String(parsed.folder_id || '');
      const requestedBy = String(parsed.requested_by || '');
      const recipient = String(parsed.recipient_aregoland_id || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId || !folderId || !recipient) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, folder_id und recipient_aregoland_id erforderlich' }));
        return;
      }
      if (!requestedBy || requestedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requested_by_mismatch' }));
        return;
      }
      if (recipient === requestedBy) {
        // Sich-selbst-adressieren ist Unsinn — Eintrag in der Haus-Wolke
        // reicht, Patient-Kopie wäre dasselbe Konto.
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'recipient_must_differ_from_sender' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `space-cloud-file-cross-owner-upload-urls|${spaceId}|${folderId}|${requestedBy}|${recipient}|${timestamp}`;
      const ok = await verifyEcdsaSignature(requestedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Adressat muss im user_directory bekannt sein (sonst hat er keinen
      // Public-Key, mit dem der Sender verschlüsseln könnte).
      const recipRows = db.exec(
        `SELECT aregoland_id FROM user_directory WHERE aregoland_id = ?`,
        [recipient],
      );
      if (!recipRows.length || !recipRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'recipient_unknown' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      // Haus-Blob: normaler Pfad — erste Chain-Position für den Top-Ordner.
      const top = findTopSpaceCloudFolder(folderId, spaceId) || folder;
      const chain = resolveSpaceCloudChain(spaceId, top.id);
      if (!chain || chain.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      const spaceFileId = generateSpaceCloudFileId();
      const spaceStorageKey = generateSpaceCloudStorageKey(spaceId, spaceFileId);
      const spaceEntry = chain[0];
      let spaceUploadUrl;
      if (typeof spaceEntry.adapter.downloadFile === 'function') {
        const token = mintProxyToken({
          scope: 'space-cloud-upload',
          space_id: spaceId,
          folder_id: top.id,
          file_id: spaceFileId,
          storage_key: spaceStorageKey,
          provider: spaceEntry.provider,
          mime_type: mimeType,
          exp: Date.now() + 15 * 60 * 1000,
        });
        spaceUploadUrl = `/space-cloud-proxy/upload?token=${encodeURIComponent(token)}`;
      } else {
        spaceUploadUrl = await spaceEntry.adapter.getUploadUrl(spaceStorageKey, mimeType);
      }
      // Patient-Blob: Default-Adapter (aregoland-hetzner) — Sender hat keine
      // Hoheit über die Patient-Provider-Kette. Eingang-Ordner wird bei
      // Commit angelegt; hier reicht die file-id und der storage-key.
      const patientFileId = generateCloudFileId();
      const patientStorageKey = generateCloudStorageKey(recipient, patientFileId);
      let patientUploadUrl;
      if (typeof defaultAdapter.downloadFile === 'function') {
        const token = mintProxyToken({
          scope: 'user-cloud-upload',
          owner: recipient,
          folder_id: '__pending_cross_owner__',
          file_id: patientFileId,
          storage_key: patientStorageKey,
          provider: DEFAULT_STORAGE_PROVIDER,
          mime_type: mimeType,
          exp: Date.now() + 15 * 60 * 1000,
        });
        patientUploadUrl = `/user-cloud-proxy/upload?token=${encodeURIComponent(token)}`;
      } else {
        patientUploadUrl = await defaultAdapter.getUploadUrl(patientStorageKey, mimeType);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_file_id: spaceFileId,
        space_storage_key: spaceStorageKey,
        space_storage_provider: spaceEntry.provider,
        space_upload_url: spaceUploadUrl,
        patient_file_id: patientFileId,
        patient_storage_key: patientStorageKey,
        patient_storage_provider: DEFAULT_STORAGE_PROVIDER,
        patient_upload_url: patientUploadUrl,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1226b] cross-owner/upload-urls:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upload_urls_failed' }));
    }
    return;
  }

  // POST /space-cloud-file/cross-owner/commit — atomare Doppel-Commit nach
  // dem Doppel-Upload. Server legt die Haus-Wolke-Reihe + die Patient-Wolke-
  // Reihe an und verlinkt sie über recipient_user_file_id ↔ source_space_file_id.
  //
  // Body: { space_id, space_name, committed_by, recipient_aregoland_id,
  //         space_file_id, space_storage_key,
  //         patient_file_id, patient_storage_key,
  //         name, mime_type, size_bytes,
  //         folder_id (Haus-Ordner), mls_epoch?,
  //         deletable_after?, signature, timestamp }
  //
  // Canonical:
  //   space-cloud-file-cross-owner-commit|<space_id>|<committed_by>|<recipient>
  //     |<space_file_id>|<space_storage_key>|<patient_file_id>|<patient_storage_key>
  //     |<folder_id>|<mls_epoch ?? "">|<deletable_after ?? "">|<ts>
  if (req.method === 'POST' && req.url === '/space-cloud-file/cross-owner/commit') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const spaceName = String(parsed.space_name || '').trim();
      const committedBy = String(parsed.committed_by || '');
      const recipient = String(parsed.recipient_aregoland_id || '');
      const spaceFileId = String(parsed.space_file_id || '');
      const spaceStorageKey = String(parsed.space_storage_key || '');
      const patientFileId = String(parsed.patient_file_id || '');
      const patientStorageKey = String(parsed.patient_storage_key || '');
      const name = String(parsed.name || '').trim();
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const sizeBytes = Number.isFinite(parsed.size_bytes)
        ? Math.max(0, parseInt(parsed.size_bytes, 10)) : 0;
      const folderId = String(parsed.folder_id || '');
      const mlsEpochRaw = parsed.mls_epoch;
      const mlsEpoch = (mlsEpochRaw === null || mlsEpochRaw === undefined || mlsEpochRaw === '')
        ? null
        : (Number.isFinite(Number(mlsEpochRaw)) ? Math.max(0, Math.trunc(Number(mlsEpochRaw))) : null);
      const mlsEpochCanon = mlsEpoch === null ? '' : String(mlsEpoch);
      const deletableAfter = normalizeDeletableAfter(parsed.deletable_after);
      if (deletableAfter === false) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deletable_after_invalid' }));
        return;
      }
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId || !committedBy || !recipient || !spaceFileId || !spaceStorageKey
          || !patientFileId || !patientStorageKey || !folderId || !name) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'pflicht_felder_fehlen' }));
        return;
      }
      if (committedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'committed_by_mismatch' }));
        return;
      }
      if (recipient === committedBy) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'recipient_must_differ_from_sender' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      // Storage-Key-Prefix-Checks — verhindern, dass jemand fremde Keys
      // hereinmogelt.
      if (!spaceStorageKey.startsWith(`space-cloud/${spaceId}/`)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_storage_key_mismatch' }));
        return;
      }
      if (!patientStorageKey.startsWith(`user-cloud/${recipient}/`)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'patient_storage_key_mismatch' }));
        return;
      }
      const canonical = `space-cloud-file-cross-owner-commit|${spaceId}|${committedBy}|${recipient}|${spaceFileId}|${spaceStorageKey}|${patientFileId}|${patientStorageKey}|${folderId}|${mlsEpochCanon}|${deletableAfter || ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(committedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const folder = findSpaceCloudFolder(folderId, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      // Haus-Provider-Auflösung über den Top-Ordner (Storage-Provider kommt
      // aus der Chain — symmetrisch zu /space-cloud-file/commit).
      const top = findTopSpaceCloudFolder(folderId, spaceId) || folder;
      const chain = resolveSpaceCloudChain(spaceId, top.id);
      const spaceProvider = chain && chain.length ? chain[0].provider : DEFAULT_STORAGE_PROVIDER;
      // Eingang-Ordner für den Empfänger anlegen / finden.
      const inboxFolderId = ensureUserCloudInboxFolder(recipient);
      const nowIso = new Date().toISOString();
      // Haus-Reihe + Patient-Reihe atomar einfügen + Cross-Reference setzen.
      // sql.js kennt keine Transaktionen — wir setzen die Inserts hintereinander
      // und tragen die Cross-Reference nach. Bei Fehler räumt der nächste Aufruf
      // (Defensiv-Pattern, kein Disaster, weil das Patient-Blob bereits liegt).
      db.run(
        `INSERT INTO space_cloud_files
           (id, owner_space_id, folder_id, name, mime_type, size_bytes,
            storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch,
            deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [spaceFileId, spaceId, folderId, name, mimeType, sizeBytes,
         spaceProvider, spaceStorageKey, committedBy, nowIso, mlsEpoch,
         deletableAfter || null, recipient, patientFileId, nowIso],
      );
      db.run(
        `INSERT INTO user_cloud_files
           (id, owner_aregoland_id, folder_id, name, mime_type, size_bytes,
            storage_provider, storage_key, created_at,
            deletable_after, source_space_id, source_space_file_id, source_space_name, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [patientFileId, recipient, inboxFolderId, name, mimeType, sizeBytes,
         DEFAULT_STORAGE_PROVIDER, patientStorageKey, nowIso,
         deletableAfter || null, spaceId, spaceFileId, spaceName || null, nowIso],
      );
      const spaceRows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ?`,
        [spaceFileId],
      );
      const patientRows = db.exec(
        `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
           FROM user_cloud_files WHERE id = ?`,
        [patientFileId],
      );
      const spaceFile = spaceRows.length && spaceRows[0].values.length
        ? spaceCloudFileRowToPublic(spaceRows[0].values[0]) : null;
      const patientFile = patientRows.length && patientRows[0].values.length
        ? cloudFileRowToPublic(patientRows[0].values[0]) : null;
      // P2P-Prinzip: Wakeup ohne Inhalt — App holt Details über
      // authentifizierten Sync-Pfad und zeigt selbst den Banner.
      try {
        const tokenRows = db.exec(
          `SELECT token, provider FROM push_tokens WHERE aregoland_id = ?`,
          [recipient],
        );
        if (tokenRows.length && tokenRows[0].values.length) {
          for (const [token, provider] of tokenRows[0].values) {
            try {
              if (provider === 'fcm') await sendFcmWakeup(token);
            } catch { /* Token ungültig — Maintenance räumt es auf */ }
          }
        }
      } catch (pushErr) {
        console.error('[Cross-Owner-1226b] Wakeup-Push fehlgeschlagen:', pushErr.message);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, space_file: spaceFile, patient_file: patientFile }));
    } catch (err) {
      console.error('[SpaceCloud-1226b] cross-owner/commit:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-cloud-file/download-url?space_id=...&file_id=... — signierte
  // Download-URL. Header-Auth (kein Setz-Endpoint, kein Setz-Signatur-Pfad).
  if (req.method === 'GET' && req.url.startsWith('/space-cloud-file/download-url')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id') || '';
      const fileId = url.searchParams.get('file_id') || '';
      if (!spaceId || !fileId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id und file_id erforderlich' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(spaceId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(rows[0].values[0]);
      // 1224b: Adapter über den in den Metadaten gespeicherten Provider —
      // Chain darf sich nach dem Upload ändern, ohne Bestand zu verlieren.
      const adapter = resolveSpaceCloudAdapterByProvider(
        spaceId, file.folder_id, file.storage_provider,
      );
      if (!adapter) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      // 1224c: Proxy-Pfad für alle Adapter mit `downloadFile`-Helper.
      let downloadUrl;
      let downloadBridgeToken = null;
      if (typeof adapter.downloadFile === 'function') {
        const top = findTopSpaceCloudFolder(file.folder_id, spaceId) || { id: file.folder_id };
        const token = mintProxyToken({
          scope: 'space-cloud-download',
          space_id: spaceId,
          folder_id: top.id,
          file_id: file.id,
          storage_key: file.storage_key,
          provider: adapter.provider,
          mime_type: file.mime_type,
          exp: Date.now() + 15 * 60 * 1000,
        });
        downloadUrl = `/space-cloud-proxy/download?token=${encodeURIComponent(token)}`;
      } else {
        downloadUrl = await adapter.getFileUrl(file.storage_key);
        // 1227c: Bridge-Token für Haus-Wolke-Downloads aus einem anderen
        // Mitglied-Gerät. Owner = Verwalter, der den Eintrag gesetzt hat
        // (`config.owner_aregoland_id`), Fallback: Aufrufer (Self-Hosting).
        if (adapter.provider === 'aregoland-desktop') {
          const chainEntry = resolveSpaceCloudChain(spaceId, file.folder_id)?.find(c => c.provider === 'aregoland-desktop');
          const ownerId = String(chainEntry?.config?.owner_aregoland_id || callerId);
          downloadBridgeToken = mintProxyToken({
            scope: 'aregoland-desktop-bridge',
            op: 'download',
            owner_id: ownerId,
            storage_key: file.storage_key,
            mime_type: file.mime_type,
            requester_id: String(callerId),
            exp: Date.now() + 15 * 60 * 1000,
          });
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        ...(downloadBridgeToken ? { desktop_bridge_token: downloadBridgeToken } : {}),
        file_id: file.id,
        storage_key: file.storage_key,
        storage_provider: adapter.provider,
        download_url: downloadUrl,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] GET /space-cloud-file/download-url:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'download_url_failed' }));
    }
    return;
  }

  // 1226b: PATCH /space-cloud-file/:id/deletable-after — Lösch-Kennzeichen
  // pro Haus-Wolke-Datei. Body:
  //   { space_id, updated_by, deletable_after, signature, timestamp }
  // Canonical: space-cloud-file-deletable-after|<space_id>|<file_id>|<updated_by>|<deletable_after>|<ts>
  if (req.method === 'PATCH' && /^\/space-cloud-file\/[^/]+\/deletable-after$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const updatedBy = String(parsed.updated_by || '');
      const deletableAfter = normalizeDeletableAfter(parsed.deletable_after);
      if (deletableAfter === false) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deletable_after_invalid' }));
        return;
      }
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!updatedBy || updatedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'updated_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `space-cloud-file-deletable-after|${spaceId}|${fileId}|${updatedBy}|${deletableAfter || ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(updatedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const before = db.exec(
        `SELECT 1 FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(spaceId)],
      );
      if (!before.length || !before[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      db.run(
        `UPDATE space_cloud_files SET deletable_after = ? WHERE id = ? AND owner_space_id = ?`,
        [deletableAfter || null, String(fileId), String(spaceId)],
      );
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const file = spaceCloudFileRowToPublic(rows[0].values[0]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file }));
    } catch (err) {
      console.error('[SpaceCloud-1226b] PATCH /space-cloud-file/:id/deletable-after:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /space-cloud-file/:id — Datei aus Storage + DB entfernen. Body:
  // { space_id, deleted_by, signature, timestamp }
  if (req.method === 'DELETE' && /^\/space-cloud-file\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const deletedBy = String(parsed.deleted_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!deletedBy || deletedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'deleted_by_mismatch' }));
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
      const canonical = `space-cloud-file-delete|${spaceId}|${fileId}|${deletedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(deletedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(spaceId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(rows[0].values[0]);
      // 1242: Soft-Delete in den Papierkorb. Bytes bleiben beim Provider —
      // Aregoland markiert nur als gelöscht. Storage-Roundtrip läuft erst beim
      // Purge (POST /space-cloud-file/:id/purge bzw. trash/empty).
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'already_in_trash' }));
        return;
      }
      const nowIso = new Date().toISOString();
      db.run(
        `UPDATE space_cloud_files SET deleted_at = ? WHERE id = ? AND owner_space_id = ?`,
        [nowIso, String(fileId), spaceId],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deleted_at: nowIso }));
    } catch (err) {
      console.error('[SpaceCloud-1222d] DELETE /space-cloud-file:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1242: Papierkorb für die Haus-Wolke (Card 10.16) ────────────
  //
  // Spiegel der Nutzer-Wolke-Endpoints. Auth-Modell wie üblich: Header-ID +
  // ECDSA-Signatur des Aktors. Mitglieder-/Rollen-Check läuft client-seitig.

  // GET /space-cloud-file/trash?space_id=… — Liste aller Soft-Delete-Einträge.
  if (req.method === 'GET' && req.url.startsWith('/space-cloud-file/trash')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id') || '';
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE owner_space_id = ? AND deleted_at IS NOT NULL
           ORDER BY deleted_at DESC`,
        [String(spaceId)],
      );
      const files = rows.length && rows[0].values.length
        ? rows[0].values.map(spaceCloudFileRowToPublic)
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ space_id: String(spaceId), files }));
    } catch (err) {
      console.error('[SpaceCloud-1242] GET /space-cloud-file/trash:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /space-cloud-file/:id/restore — Soft-Delete zurücknehmen.
  // Body: { space_id, restored_by, signature, timestamp }.
  // Canonical: space-cloud-file-restore|<space_id>|<file_id>|<restored_by>|<ts>.
  if (req.method === 'POST' && /^\/space-cloud-file\/[^/]+\/restore$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const restoredBy = String(parsed.restored_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!restoredBy || restoredBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const canonical = `space-cloud-file-restore|${spaceId}|${fileId}|${restoredBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(restoredBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(spaceId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(rows[0].values[0]);
      if (!file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_in_trash' }));
        return;
      }
      const folder = findSpaceCloudFolder(file.folder_id, spaceId);
      if (!folder) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_gone' }));
        return;
      }
      db.run(
        `UPDATE space_cloud_files SET deleted_at = NULL WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), spaceId],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[SpaceCloud-1242] POST /space-cloud-file/:id/restore:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /space-cloud-file/:id/purge — endgültig löschen.
  // Body: { space_id, purged_by, signature, timestamp }.
  // Canonical: space-cloud-file-purge|<space_id>|<file_id>|<purged_by>|<ts>.
  if (req.method === 'POST' && /^\/space-cloud-file\/[^/]+\/purge$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const purgedBy = String(parsed.purged_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!purgedBy || purgedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const canonical = `space-cloud-file-purge|${spaceId}|${fileId}|${purgedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(purgedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(spaceId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(rows[0].values[0]);
      if (!file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_in_trash' }));
        return;
      }
      try {
        const adapter = resolveSpaceCloudAdapterByProvider(
          spaceId, file.folder_id, file.storage_provider,
        );
        if (adapter) await adapter.deleteFile(file.storage_key);
      } catch (storageErr) {
        console.error('[SpaceCloud-1242] Purge-Storage-Löschung fehlgeschlagen:', file.storage_key, storageErr.message);
      }
      // 1243: alle alten Versionen mit aus dem Storage räumen.
      try {
        const verRows = db.exec(
          `SELECT id, storage_provider, storage_key FROM space_cloud_file_versions WHERE file_id = ?`,
          [String(fileId)],
        );
        if (verRows.length && verRows[0].values.length) {
          for (const [, vProv, vKey] of verRows[0].values) {
            try {
              const adp = resolveSpaceCloudAdapterByProvider(
                spaceId, file.folder_id, String(vProv),
              );
              if (adp) await adp.deleteFile(String(vKey));
            } catch (storageErr) {
              console.error('[SpaceCloud-1243] Purge-Versions-Storage-Löschung fehlgeschlagen:', vKey, storageErr.message);
            }
          }
        }
      } catch {}
      db.run(`DELETE FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`, [String(fileId), spaceId]);
      try {
        db.run(`DELETE FROM space_cloud_file_delete_requests WHERE space_file_id = ?`, [String(fileId)]);
      } catch {}
      try { db.run(`DELETE FROM space_cloud_file_versions WHERE file_id = ?`, [String(fileId)]); } catch {}
      // Aufgabe 1229a: Signaturen zu dieser Datei mit weg.
      try {
        db.run(`DELETE FROM file_signatures WHERE owner_type = 'space' AND file_id = ? AND owner_id = ?`, [String(fileId), spaceId]);
      } catch {}
      // Aufgabe 1253a: Tag-Reihen mit weg.
      try { db.run(`DELETE FROM space_cloud_file_tags WHERE file_id = ?`, [String(fileId)]); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[SpaceCloud-1242] POST /space-cloud-file/:id/purge:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /space-cloud-file/trash/empty — alle Trash-Einträge endgültig löschen.
  // Body: { space_id, purged_by, signature, timestamp }.
  // Canonical: space-cloud-file-trash-empty|<space_id>|<purged_by>|<ts>.
  if (req.method === 'POST' && req.url === '/space-cloud-file/trash/empty') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const purgedBy = String(parsed.purged_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!purgedBy || purgedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const canonical = `space-cloud-file-trash-empty|${spaceId}|${purgedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(purgedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(
        `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
           FROM space_cloud_files WHERE owner_space_id = ? AND deleted_at IS NOT NULL`,
        [String(spaceId)],
      );
      const files = rows.length && rows[0].values.length
        ? rows[0].values.map(spaceCloudFileRowToPublic)
        : [];
      let purged = 0;
      for (const file of files) {
        try {
          const adapter = resolveSpaceCloudAdapterByProvider(
            spaceId, file.folder_id, file.storage_provider,
          );
          if (adapter) await adapter.deleteFile(file.storage_key);
        } catch (storageErr) {
          console.error('[SpaceCloud-1242] Empty-Trash-Storage-Löschung fehlgeschlagen:', file.storage_key, storageErr.message);
        }
        // 1243: Versions-Bytes mit weg.
        try {
          const verRows = db.exec(
            `SELECT id, storage_provider, storage_key FROM space_cloud_file_versions WHERE file_id = ?`,
            [file.id],
          );
          if (verRows.length && verRows[0].values.length) {
            for (const [, vProv, vKey] of verRows[0].values) {
              try {
                const adp = resolveSpaceCloudAdapterByProvider(
                  spaceId, file.folder_id, String(vProv),
                );
                if (adp) await adp.deleteFile(String(vKey));
              } catch (storageErr) {
                console.error('[SpaceCloud-1243] Empty-Trash-Versions-Löschung fehlgeschlagen:', vKey, storageErr.message);
              }
            }
          }
        } catch {}
        db.run(`DELETE FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`, [file.id, spaceId]);
        try {
          db.run(`DELETE FROM space_cloud_file_delete_requests WHERE space_file_id = ?`, [file.id]);
        } catch {}
        try { db.run(`DELETE FROM space_cloud_file_versions WHERE file_id = ?`, [file.id]); } catch {}
        // Aufgabe 1253a: Tag-Reihen mit weg.
        try { db.run(`DELETE FROM space_cloud_file_tags WHERE file_id = ?`, [file.id]); } catch {}
        purged += 1;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, purged }));
    } catch (err) {
      console.error('[SpaceCloud-1242] POST /space-cloud-file/trash/empty:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── Aufgabe 1243: Haus-Wolke Versionierung (Card 10.17) ─────────────────
  //
  // Spiegel der Nutzer-Wolke-Endpoints mit space_id-Scoping. Auth: ECDSA-
  // Signatur des Actors; client-seitige Rollen-Prüfung wie bei den anderen
  // Haus-Wolke-Setz-Endpoints (Schreibrecht erforderlich — Server verlässt
  // sich auf den Mitglied-Check beim Folder-Resolver, der Mitgliedschaft
  // implizit bestätigt durch die signierte Operation).

  // GET /space-cloud-settings?space_id=… — Default-Retention für das Haus.
  if (req.method === 'GET' && req.url.startsWith('/space-cloud-settings')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id') || '';
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const settings = loadSpaceCloudSettings(String(spaceId));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, space_id: String(spaceId), ...settings }));
    } catch (err) {
      console.error('[SpaceCloud-1243] GET /space-cloud-settings:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // PUT /space-cloud-settings — Default-Retention für das Haus setzen.
  // Body: { space_id, updated_by, default_retention_mode, default_retention_value?, signature, timestamp }
  // Canonical: space-cloud-settings|<space_id>|<updated_by>|<mode>|<value ?? "">|<ts>
  if (req.method === 'PUT' && req.url === '/space-cloud-settings') {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const updatedBy = String(parsed.updated_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!updatedBy || updatedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const retention = normalizeRetention(parsed.default_retention_mode, parsed.default_retention_value);
      if (retention.error) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: retention.error }));
        return;
      }
      const effMode = retention.mode || 'all';
      const effValue = retention.mode === null ? null : retention.value;
      const canonical = `space-cloud-settings|${spaceId}|${updatedBy}|${effMode}|${effValue ?? ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(updatedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      saveSpaceCloudSettings(spaceId, updatedBy, effMode, effValue);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_id: spaceId,
        default_retention_mode: effMode,
        default_retention_value: effValue,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1243] PUT /space-cloud-settings:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-cloud-file/:id/versions?space_id=… — Versions-Liste.
  if (req.method === 'GET' && /^\/space-cloud-file\/[^/]+\/versions(\?|$)/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const fileId = req.url.split('/')[2].split('?')[0];
      const spaceId = url.searchParams.get('space_id') || '';
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const rows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), String(spaceId)],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const current = spaceCloudFileRowToPublic(rows[0].values[0]);
      const versionRows = db.exec(
        `SELECT id, file_id, storage_provider, storage_key, mime_type, size_bytes, mls_epoch, created_by_aregoland_id, created_at, archived_at
           FROM space_cloud_file_versions
           WHERE file_id = ? AND owner_space_id = ?
           ORDER BY archived_at DESC`,
        [String(fileId), String(spaceId)],
      );
      const versions = versionRows.length && versionRows[0].values.length
        ? versionRows[0].values.map((v) => ({
            id: String(v[0]),
            file_id: String(v[1]),
            storage_provider: String(v[2]),
            storage_key: String(v[3]),
            mime_type: String(v[4]),
            size_bytes: Number(v[5]) || 0,
            mls_epoch: v[6] === null || v[6] === undefined ? null : Number(v[6]),
            created_by_aregoland_id: String(v[7]),
            created_at: String(v[8]),
            archived_at: String(v[9]),
          }))
        : [];
      const retention = effectiveRetentionSpace(current, String(spaceId));
      const retentionSource = current.retention_mode ? 'file' : 'default';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_id: String(spaceId),
        file_id: String(fileId),
        current,
        versions,
        retention: { ...retention, source: retentionSource },
      }));
    } catch (err) {
      console.error('[SpaceCloud-1243] GET /space-cloud-file/:id/versions:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // POST /space-cloud-file/:id/versions/upload-url — neue Version: Upload-URL.
  // Body: { space_id, requested_by, mime_type?, signature, timestamp }
  // Canonical: space-cloud-file-version-upload-url|<space_id>|<file_id>|<requested_by>|<ts>
  if (req.method === 'POST' && /^\/space-cloud-file\/[^/]+\/versions\/upload-url$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const requestedBy = String(parsed.requested_by || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!requestedBy || requestedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requested_by_mismatch' }));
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
      const canonical = `space-cloud-file-version-upload-url|${spaceId}|${fileId}|${requestedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(requestedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), spaceId],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(fileRows[0].values[0]);
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_in_trash' }));
        return;
      }
      const folder = findSpaceCloudFolder(file.folder_id, spaceId);
      if (!folder) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'folder_not_found' }));
        return;
      }
      const top = findTopSpaceCloudFolder(file.folder_id, spaceId) || folder;
      const chain = resolveSpaceCloudChain(spaceId, top.id);
      if (!chain || chain.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_unavailable' }));
        return;
      }
      const versionId = generateCloudFileVersionId();
      const storageKey = generateSpaceCloudFileVersionStorageKey(spaceId, fileId, versionId);
      const candidates = [];
      for (const entry of chain) {
        try {
          let url;
          let bridgeToken = null;
          if (typeof entry.adapter.downloadFile === 'function') {
            const token = mintProxyToken({
              scope: 'space-cloud-upload',
              space_id: spaceId,
              folder_id: top.id,
              file_id: fileId,
              storage_key: storageKey,
              provider: entry.provider,
              mime_type: mimeType,
              exp: Date.now() + 15 * 60 * 1000,
            });
            url = `/space-cloud-proxy/upload?token=${encodeURIComponent(token)}`;
          } else {
            url = await entry.adapter.getUploadUrl(storageKey, mimeType);
            if (entry.provider === 'aregoland-desktop') {
              const cfg = entry.config || {};
              const ownerId = String(cfg.owner_aregoland_id || callerId);
              bridgeToken = mintProxyToken({
                scope: 'aregoland-desktop-bridge',
                op: 'upload',
                owner_id: ownerId,
                storage_key: storageKey,
                mime_type: mimeType,
                requester_id: String(callerId),
                exp: Date.now() + 15 * 60 * 1000,
              });
            }
          }
          candidates.push({
            position: entry.position,
            provider: entry.provider,
            storage_key: storageKey,
            upload_url: url,
            ...(bridgeToken ? { desktop_bridge_token: bridgeToken } : {}),
          });
        } catch (urlErr) {
          console.error('[SpaceCloud-1243] version-upload-url chain-entry failed:',
            entry.provider, urlErr.message);
        }
      }
      if (candidates.length === 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'upload_url_failed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        space_id: spaceId,
        file_id: String(fileId),
        version_id: versionId,
        storage_key: storageKey,
        storage_provider: candidates[0].provider,
        upload_url: candidates[0].upload_url,
        candidates,
      }));
    } catch (err) {
      console.error('[SpaceCloud-1243] POST /space-cloud-file/:id/versions/upload-url:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /space-cloud-file/:id/versions/commit — neue Version committen.
  // Body: { space_id, committed_by, version_id, storage_key, mime_type, size_bytes, storage_provider?, mls_epoch?, signature, timestamp }
  // Canonical: space-cloud-file-version-commit|<space_id>|<committed_by>|<file_id>|<version_id>|<storage_key>|<mls_epoch ?? "">|<storage_provider ?? "">|<ts>
  if (req.method === 'POST' && /^\/space-cloud-file\/[^/]+\/versions\/commit$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const committedBy = String(parsed.committed_by || '');
      const versionId = String(parsed.version_id || '');
      const storageKey = String(parsed.storage_key || '');
      const mimeType = String(parsed.mime_type || 'application/octet-stream');
      const sizeBytes = Number.isFinite(parsed.size_bytes)
        ? Math.max(0, parseInt(parsed.size_bytes, 10)) : 0;
      const storageProviderRaw = parsed.storage_provider !== undefined
        ? String(parsed.storage_provider || '') : '';
      const mlsEpochRaw = parsed.mls_epoch;
      const mlsEpoch = (mlsEpochRaw === null || mlsEpochRaw === undefined || mlsEpochRaw === '')
        ? null
        : (Number.isFinite(Number(mlsEpochRaw)) ? Math.max(0, Math.trunc(Number(mlsEpochRaw))) : null);
      const mlsEpochCanon = mlsEpoch === null ? '' : String(mlsEpoch);
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId || !versionId || !storageKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id, version_id, storage_key erforderlich' }));
        return;
      }
      if (!committedBy || committedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'committed_by_mismatch' }));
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
      const canonical = `space-cloud-file-version-commit|${spaceId}|${committedBy}|${fileId}|${versionId}|${storageKey}|${mlsEpochCanon}|${storageProviderRaw}|${timestamp}`;
      const ok = await verifyEcdsaSignature(committedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const expectedPrefix = `space-cloud/${spaceId}/`;
      if (!storageKey.startsWith(expectedPrefix)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_key_space_mismatch' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), spaceId],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(fileRows[0].values[0]);
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_in_trash' }));
        return;
      }
      let storageProvider = storageProviderRaw;
      if (!storageProvider) {
        const top = findTopSpaceCloudFolder(file.folder_id, spaceId);
        const chain = top ? resolveSpaceCloudChain(spaceId, top.id) : null;
        storageProvider = chain && chain.length ? chain[0].provider : DEFAULT_STORAGE_PROVIDER;
      }
      if (!KNOWN_STORAGE_PROVIDERS.includes(storageProvider)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'storage_provider_unknown' }));
        return;
      }
      const nowIso = new Date().toISOString();
      // Schritt 1: alte aktuelle Version in Versions-Tabelle.
      db.run(
        `INSERT INTO space_cloud_file_versions
           (id, file_id, owner_space_id, storage_provider, storage_key, mime_type, size_bytes, mls_epoch, created_by_aregoland_id, created_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          generateCloudFileVersionId(),
          String(fileId),
          spaceId,
          file.storage_provider,
          file.storage_key,
          file.mime_type,
          file.size_bytes,
          file.mls_epoch === null ? null : Number(file.mls_epoch),
          file.created_by_aregoland_id,
          file.created_at,
          nowIso,
        ],
      );
      // Schritt 2: space_cloud_files auf neue Werte.
      db.run(
        `UPDATE space_cloud_files
           SET storage_provider = ?, storage_key = ?, mime_type = ?, size_bytes = ?,
               mls_epoch = ?, created_by_aregoland_id = ?, created_at = ?
         WHERE id = ? AND owner_space_id = ?`,
        [storageProvider, storageKey, mimeType, sizeBytes, mlsEpoch, committedBy, nowIso, String(fileId), spaceId],
      );
      // Schritt 3: Retention-Cleanup.
      const retention = effectiveRetentionSpace(file, spaceId);
      await applyVersionRetention(
        'space', String(fileId), spaceId, file.folder_id,
        retention.mode, retention.value,
        (provider) => resolveSpaceCloudAdapterByProvider(spaceId, file.folder_id, provider),
      );
      const updatedRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const updated = updatedRows.length && updatedRows[0].values.length
        ? spaceCloudFileRowToPublic(updatedRows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: updated }));
    } catch (err) {
      console.error('[SpaceCloud-1243] POST /space-cloud-file/:id/versions/commit:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // POST /space-cloud-file/:id/versions/:vid/restore — alte Version wiederherstellen.
  // Body: { space_id, restored_by, signature, timestamp }
  // Canonical: space-cloud-file-version-restore|<space_id>|<file_id>|<version_id>|<restored_by>|<ts>
  if (req.method === 'POST' && /^\/space-cloud-file\/[^/]+\/versions\/[^/]+\/restore$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parts = req.url.split('/');
      const fileId = parts[2];
      const versionId = parts[4];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const restoredBy = String(parsed.restored_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!restoredBy || restoredBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const canonical = `space-cloud-file-version-restore|${spaceId}|${fileId}|${versionId}|${restoredBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(restoredBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), spaceId],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(fileRows[0].values[0]);
      if (file.deleted_at) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_in_trash' }));
        return;
      }
      const vRows = db.exec(
        `SELECT id, file_id, storage_provider, storage_key, mime_type, size_bytes, mls_epoch, created_by_aregoland_id, created_at, archived_at
           FROM space_cloud_file_versions
           WHERE id = ? AND file_id = ? AND owner_space_id = ?`,
        [String(versionId), String(fileId), spaceId],
      );
      if (!vRows.length || !vRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'version_not_found' }));
        return;
      }
      const v = vRows[0].values[0];
      const vProvider = String(v[2]);
      const vKey = String(v[3]);
      const vMime = String(v[4]);
      const vSize = Number(v[5]) || 0;
      const vMlsEpoch = v[6] === null || v[6] === undefined ? null : Number(v[6]);
      const vCreatedBy = String(v[7]);
      const vCreatedAt = String(v[8]);
      const nowIso = new Date().toISOString();
      db.run(
        `INSERT INTO space_cloud_file_versions
           (id, file_id, owner_space_id, storage_provider, storage_key, mime_type, size_bytes, mls_epoch, created_by_aregoland_id, created_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          generateCloudFileVersionId(),
          String(fileId),
          spaceId,
          file.storage_provider,
          file.storage_key,
          file.mime_type,
          file.size_bytes,
          file.mls_epoch === null ? null : Number(file.mls_epoch),
          file.created_by_aregoland_id,
          file.created_at,
          nowIso,
        ],
      );
      db.run(
        `UPDATE space_cloud_files
           SET storage_provider = ?, storage_key = ?, mime_type = ?, size_bytes = ?,
               mls_epoch = ?, created_by_aregoland_id = ?, created_at = ?
         WHERE id = ? AND owner_space_id = ?`,
        [vProvider, vKey, vMime, vSize, vMlsEpoch, vCreatedBy, vCreatedAt, String(fileId), spaceId],
      );
      db.run(
        `DELETE FROM space_cloud_file_versions WHERE id = ? AND file_id = ? AND owner_space_id = ?`,
        [String(versionId), String(fileId), spaceId],
      );
      const retention = effectiveRetentionSpace(file, spaceId);
      await applyVersionRetention(
        'space', String(fileId), spaceId, file.folder_id,
        retention.mode, retention.value,
        (provider) => resolveSpaceCloudAdapterByProvider(spaceId, file.folder_id, provider),
      );
      const updatedRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const updated = updatedRows.length && updatedRows[0].values.length
        ? spaceCloudFileRowToPublic(updatedRows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: updated }));
    } catch (err) {
      console.error('[SpaceCloud-1243] POST /space-cloud-file/:id/versions/:vid/restore:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // DELETE /space-cloud-file/:id/versions/:vid — alte Version endgültig löschen.
  // Body: { space_id, deleted_by, signature, timestamp }
  // Canonical: space-cloud-file-version-delete|<space_id>|<file_id>|<version_id>|<deleted_by>|<ts>
  if (req.method === 'DELETE' && /^\/space-cloud-file\/[^/]+\/versions\/[^/]+$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const parts = req.url.split('/');
      const fileId = parts[2];
      const versionId = parts[4];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const deletedBy = String(parsed.deleted_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!deletedBy || deletedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const canonical = `space-cloud-file-version-delete|${spaceId}|${fileId}|${versionId}|${deletedBy}|${timestamp}`;
      const ok = await verifyEcdsaSignature(deletedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const vRows = db.exec(
        `SELECT id, file_id, storage_provider, storage_key
           FROM space_cloud_file_versions
           WHERE id = ? AND file_id = ? AND owner_space_id = ?`,
        [String(versionId), String(fileId), spaceId],
      );
      if (!vRows.length || !vRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'version_not_found' }));
        return;
      }
      const v = vRows[0].values[0];
      const vProvider = String(v[2]);
      const vKey = String(v[3]);
      const fileRows = db.exec(
        `SELECT folder_id FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), spaceId],
      );
      const folderId = fileRows.length && fileRows[0].values.length
        ? String(fileRows[0].values[0][0]) : null;
      const adapter = folderId
        ? resolveSpaceCloudAdapterByProvider(spaceId, folderId, vProvider) : null;
      await bestEffortDeleteStorage(adapter, vKey, 'SpaceVersion-Delete');
      db.run(
        `DELETE FROM space_cloud_file_versions WHERE id = ? AND file_id = ? AND owner_space_id = ?`,
        [String(versionId), String(fileId), spaceId],
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[SpaceCloud-1243] DELETE /space-cloud-file/:id/versions/:vid:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // PUT /space-cloud-file/:id/retention — Per-Datei-Retention setzen.
  // Body: { space_id, updated_by, retention_mode, retention_value?, signature, timestamp }
  // Canonical: space-cloud-file-retention|<space_id>|<file_id>|<updated_by>|<mode ?? "">|<value ?? "">|<ts>
  if (req.method === 'PUT' && /^\/space-cloud-file\/[^/]+\/retention$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const updatedBy = String(parsed.updated_by || '');
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      if (!updatedBy || updatedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'actor_mismatch' }));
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
      const retention = normalizeRetention(parsed.retention_mode, parsed.retention_value);
      if (retention.error) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: retention.error }));
        return;
      }
      const canonical = `space-cloud-file-retention|${spaceId}|${fileId}|${updatedBy}|${retention.mode || ''}|${retention.value ?? ''}|${timestamp}`;
      const ok = await verifyEcdsaSignature(updatedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ? AND owner_space_id = ?`,
        [String(fileId), spaceId],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const file = spaceCloudFileRowToPublic(fileRows[0].values[0]);
      db.run(
        `UPDATE space_cloud_files SET retention_mode = ?, retention_value = ?
           WHERE id = ? AND owner_space_id = ?`,
        [retention.mode, retention.value === null ? null : Number(retention.value), String(fileId), spaceId],
      );
      const eff = retention.mode
        ? { mode: retention.mode, value: retention.value }
        : effectiveRetentionSpace({ retention_mode: null }, spaceId);
      const purgeResult = await applyVersionRetention(
        'space', String(fileId), spaceId, file.folder_id,
        eff.mode, eff.value,
        (provider) => resolveSpaceCloudAdapterByProvider(spaceId, file.folder_id, provider),
      );
      const updatedRows = db.exec(
        `SELECT ${SPACE_CLOUD_FILE_COLUMNS}
           FROM space_cloud_files WHERE id = ?`,
        [String(fileId)],
      );
      const updated = updatedRows.length && updatedRows[0].values.length
        ? spaceCloudFileRowToPublic(updatedRows[0].values[0]) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: updated, purged: purgeResult.purged }));
    } catch (err) {
      console.error('[SpaceCloud-1243] PUT /space-cloud-file/:id/retention:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── 1226b: Lösch-Anfrage-Flow (Card 6.74 / 10.7) ────────────────────────
  //
  // Patient kann beim Haus die Löschung seiner Akte anfragen, Admin
  // entscheidet annehmen oder ablehnen. Mechanik analog Mitglied-Anfragen
  // (Card 6.7). Bei „annehmen" werden beide Reihen + Storage-Blobs gelöscht.
  //
  // POST /user-cloud-file/:id/delete-request — Patient stellt Anfrage.
  // Body: { owner, reason?, signature, timestamp }
  // Voraussetzung: file.source_space_id ist gesetzt (= Cross-Owner-Kopie).
  // Canonical: cloud-file-delete-request|<file_id>|<owner>|<reason>|<ts>
  if (req.method === 'POST' && /^\/user-cloud-file\/[^/]+\/delete-request$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const fileId = req.url.split('/')[2];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const owner = String(parsed.owner || '');
      const reason = String(parsed.reason || '').slice(0, 500);
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (!owner || owner !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'owner_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `cloud-file-delete-request|${fileId}|${owner}|${reason}|${timestamp}`;
      const ok = await verifyEcdsaSignature(owner, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const fileRows = db.exec(
        `SELECT source_space_id, source_space_file_id FROM user_cloud_files
           WHERE id = ? AND owner_aregoland_id = ?`,
        [String(fileId), owner],
      );
      if (!fileRows.length || !fileRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'file_not_found' }));
        return;
      }
      const [sourceSpaceId, sourceSpaceFileId] = fileRows[0].values[0];
      if (!sourceSpaceId || !sourceSpaceFileId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_a_cross_owner_copy' }));
        return;
      }
      // Idempotent: wenn schon eine offene Anfrage existiert, geben wir sie zurück
      // statt eine zweite anzulegen (Doppel-Klick-Schutz).
      const existing = db.exec(
        `SELECT id FROM space_cloud_file_delete_requests
           WHERE space_file_id = ? AND requested_by_aregoland_id = ? AND status = 'pending'`,
        [String(sourceSpaceFileId), owner],
      );
      let requestId;
      if (existing.length && existing[0].values.length) {
        requestId = String(existing[0].values[0][0]);
      } else {
        requestId = `dreq-${Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(12))).toString('base64url')}`;
        const nowIso = new Date().toISOString();
        db.run(
          `INSERT INTO space_cloud_file_delete_requests
             (id, space_file_id, owner_space_id, requested_by_aregoland_id, reason, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
          [requestId, String(sourceSpaceFileId), String(sourceSpaceId), owner, reason, nowIso],
        );
        // Wakeup an alle Haus-Admins — der Server kennt die Admin-Liste nicht
        // (kein Mitglieder-Roster, siehe Card 6.74), also wakeup an alle, die
        // Push-Tokens haben und Mitglied der MLS-Gruppe sind. Pragmatisch
        // einfacher: Wakeup an den Haus-Founder (steht in public_spaces).
        try {
          const founderRows = db.exec(
            `SELECT gruender_id FROM public_spaces WHERE space_id = ?`,
            [String(sourceSpaceId)],
          );
          if (founderRows.length && founderRows[0].values.length) {
            const founder = String(founderRows[0].values[0][0]);
            const tokRows = db.exec(`SELECT token, provider FROM push_tokens WHERE aregoland_id = ?`, [founder]);
            if (tokRows.length && tokRows[0].values.length) {
              for (const [token, provider] of tokRows[0].values) {
                try {
                  if (provider === 'fcm') await sendFcmWakeup(token);
                } catch {}
              }
            }
          }
        } catch (pushErr) {
          console.error('[Cross-Owner-1226b] Lösch-Anfrage-Wakeup fehlgeschlagen:', pushErr.message);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, request_id: requestId }));
    } catch (err) {
      console.error('[Cloud-1226b] delete-request:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // GET /space-cloud-file/delete-requests?space_id=…&status=pending|all
  // — offene/alle Lösch-Anfragen für ein Haus. Header-Auth (Mitglieder-/Admin-
  //   Filter läuft client-seitig wie Rest der Haus-Wolke; Server gibt alle
  //   zurück, die Admin-Sicht filtert auf eigenen Wirkungs-Kreis).
  if (req.method === 'GET' && req.url.startsWith('/space-cloud-file/delete-requests')) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const url = new URL(req.url, 'http://x');
      const spaceId = url.searchParams.get('space_id') || '';
      const status = url.searchParams.get('status') || 'pending';
      if (!spaceId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id erforderlich' }));
        return;
      }
      const sqlStatus = status === 'all' ? '%' : status;
      const rows = db.exec(
        `SELECT id, space_file_id, owner_space_id, requested_by_aregoland_id, reason, status,
                decided_by_aregoland_id, decided_at, decided_reason, created_at
           FROM space_cloud_file_delete_requests
          WHERE owner_space_id = ? AND status LIKE ?
          ORDER BY created_at DESC`,
        [String(spaceId), sqlStatus],
      );
      const requests = [];
      if (rows.length && rows[0].values.length) {
        for (const r of rows[0].values) {
          requests.push({
            id: String(r[0]),
            space_file_id: String(r[1]),
            owner_space_id: String(r[2]),
            requested_by_aregoland_id: String(r[3]),
            reason: r[4] ? String(r[4]) : '',
            status: String(r[5]),
            decided_by_aregoland_id: r[6] ? String(r[6]) : '',
            decided_at: r[7] ? String(r[7]) : '',
            decided_reason: r[8] ? String(r[8]) : '',
            created_at: String(r[9]),
          });
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, requests }));
    } catch (err) {
      console.error('[Cloud-1226b] GET delete-requests:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'failed' }));
    }
    return;
  }

  // POST /space-cloud-file/delete-request/:id/decide — Admin annehmen/ablehnen.
  // Body: { space_id, decided_by, decision: 'accept'|'reject', reason?,
  //         signature, timestamp }
  // Bei „accept": Storage-Blob + Haus-Reihe + Patient-Reihe + Patient-Blob
  //              werden alle gelöscht.
  // Canonical: space-cloud-file-delete-request-decide|<request_id>|<decided_by>|<decision>|<reason>|<ts>
  if (req.method === 'POST' && /^\/space-cloud-file\/delete-request\/[^/]+\/decide$/.test(req.url)) {
    try {
      const callerId = req.headers['x-aregoland-id'];
      if (!callerId) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_header_required' }));
        return;
      }
      const requestId = req.url.split('/')[3];
      const parsed = JSON.parse((await readBody(req)) || '{}');
      const spaceId = String(parsed.space_id || '');
      const decidedBy = String(parsed.decided_by || '');
      const decision = String(parsed.decision || '');
      const reason = String(parsed.reason || '').slice(0, 500);
      const signature = parsed.signature;
      const timestamp = parsed.timestamp;
      if (decision !== 'accept' && decision !== 'reject') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'decision_must_be_accept_or_reject' }));
        return;
      }
      if (!spaceId || !decidedBy || decidedBy !== String(callerId)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'decided_by_mismatch' }));
        return;
      }
      if (!signature || typeof timestamp !== 'number'
          || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'signature_required' }));
        return;
      }
      const canonical = `space-cloud-file-delete-request-decide|${requestId}|${decidedBy}|${decision}|${reason}|${timestamp}`;
      const ok = await verifyEcdsaSignature(decidedBy, String(signature), canonical);
      if (!ok) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const reqRows = db.exec(
        `SELECT space_file_id, owner_space_id, status
           FROM space_cloud_file_delete_requests WHERE id = ?`,
        [String(requestId)],
      );
      if (!reqRows.length || !reqRows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'request_not_found' }));
        return;
      }
      const [spaceFileId, ownerSpaceId, currentStatus] = reqRows[0].values[0];
      if (String(ownerSpaceId) !== String(spaceId)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_mismatch' }));
        return;
      }
      if (String(currentStatus) !== 'pending') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'already_decided' }));
        return;
      }
      const nowIso = new Date().toISOString();
      const newStatus = decision === 'accept' ? 'accepted' : 'rejected';
      db.run(
        `UPDATE space_cloud_file_delete_requests
            SET status = ?, decided_by_aregoland_id = ?, decided_at = ?, decided_reason = ?
          WHERE id = ?`,
        [newStatus, decidedBy, nowIso, reason, String(requestId)],
      );
      if (decision === 'accept') {
        // Kaskaden-Löschung: Haus-Reihe + Patient-Reihe + beide Storage-Blobs.
        const spaceFileRow = db.exec(
          `SELECT id, owner_space_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_by_aregoland_id, created_at, mls_epoch, deletable_after, recipient_aregoland_id, recipient_user_file_id, recipient_received_at, deleted_at, retention_mode, retention_value
             FROM space_cloud_files WHERE id = ?`,
          [String(spaceFileId)],
        );
        if (spaceFileRow.length && spaceFileRow[0].values.length) {
          const spaceFile = spaceCloudFileRowToPublic(spaceFileRow[0].values[0]);
          try {
            const adapter = resolveSpaceCloudAdapterByProvider(
              spaceFile.owner_space_id, spaceFile.folder_id, spaceFile.storage_provider,
            );
            if (adapter) await adapter.deleteFile(spaceFile.storage_key);
          } catch (storageErr) {
            console.error('[Cross-Owner-1226b] Haus-Storage-Löschung fehlgeschlagen:',
              spaceFile.storage_key, storageErr.message);
          }
          db.run(`DELETE FROM space_cloud_files WHERE id = ?`, [String(spaceFileId)]);
          // Aufgabe 1229a: Signaturen zur Haus-Datei mit weg.
          try {
            db.run(`DELETE FROM file_signatures WHERE owner_type = 'space' AND file_id = ? AND owner_id = ?`,
                   [String(spaceFileId), spaceFile.owner_space_id]);
          } catch {}
          if (spaceFile.recipient_user_file_id) {
            const patientRows = db.exec(
              `SELECT id, owner_aregoland_id, folder_id, name, mime_type, size_bytes, storage_provider, storage_key, created_at, external_url, deletable_after, source_space_id, source_space_file_id, source_space_name, received_at, deleted_at, retention_mode, retention_value
                 FROM user_cloud_files WHERE id = ?`,
              [spaceFile.recipient_user_file_id],
            );
            if (patientRows.length && patientRows[0].values.length) {
              const patientFile = cloudFileRowToPublic(patientRows[0].values[0]);
              if (!patientFile.external_url) {
                try {
                  const adapter = resolveCloudFolderAdapterByProvider(
                    patientFile.folder_id, patientFile.owner_aregoland_id, patientFile.storage_provider,
                  );
                  if (adapter) await adapter.deleteFile(patientFile.storage_key);
                } catch (storageErr) {
                  console.error('[Cross-Owner-1226b] Patient-Storage-Löschung fehlgeschlagen:',
                    patientFile.storage_key, storageErr.message);
                }
              }
              db.run(`DELETE FROM user_cloud_files WHERE id = ?`, [patientFile.id]);
              // Aufgabe 1229a: Signaturen zur Patient-Datei mit weg.
              try {
                db.run(`DELETE FROM file_signatures WHERE owner_type = 'user' AND file_id = ? AND owner_id = ?`,
                       [patientFile.id, patientFile.owner_aregoland_id]);
              } catch {}
            }
          }
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, decision, status: newStatus }));
    } catch (err) {
      console.error('[Cloud-1226b] delete-request/decide:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

  // ── POST /space-sender-key-share — 1175c Sender-Key an einen Empfänger relayen ─
  //
  // Body: { target_user_id, payload }. Der Payload trägt den mit der 1:1-libsignal-
  // Session des Empfängers verschlüsselten Sender-Key (channelId + AES-GCM-256-Key)
  // sowie den Absender. Der Server ist Relay — er sieht nur Ciphertext. Online-
  // Empfänger bekommen den Share sofort per WS, Offline-Empfänger über den
  // inbox-Buffer (24h TTL, max 20 — analog zu /space-sync).
  if (req.method === 'POST' && req.url === '/space-sender-key-share') {
    try {
      const body = await readBody(req);
      const { target_user_id, payload } = JSON.parse(body);
      if (!target_user_id || !payload) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_user_id und payload erforderlich' }));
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
      if (!delivered) {
        const inboxRoom = `inbox:${target_user_id}`;
        storePending(inboxRoom, msg);
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered }));
    } catch {
      res.writeHead(400); res.end();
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

  // ── POST /booking-relay — Buchungs-Sync/-Aktion an einen User weiterleiten ──
  // Aufgabe 190b (Modul 6.12): Moderator-autoritatives Buchungs-Sync
  // (Variante C). Mitglied → Moderator (kind: book_slot/cancel_slot/
  // submit_request/request_sync) und Moderator → Mitglied (kind: sync, pro
  // Empfänger gefilterte Sicht). Reiner Relay über den einheitlichen
  // Inbox-Liefer-Pfad (Live-WS → verknüpfte Geräte → 24-h-Puffer). Der Server
  // filtert NICHT — die Privatsphäre-Filterung passiert sender-seitig
  // (Moderator) vor dem Versand pro Empfänger.
  if (req.method === 'POST' && req.url === '/booking-relay') {
    try {
      const body = await readBody(req);
      const { target_user_id, message } = JSON.parse(body);
      if (!target_user_id || !message || typeof message !== 'object') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_user_id und message erforderlich' }));
        return;
      }
      const msg = JSON.stringify({ type: 'booking_relay', ...message });
      const result = deliverToInbox(target_user_id, msg);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered: result.delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /directory — Nutzer im Verzeichnis registrieren / Heartbeat ────────
  if (req.method === 'POST' && req.url === '/directory') {
    try {
      const body = await readBody(req);
      const { aregolandId, displayName, firstName, lastName, nickname, publicKeyJwk, signature, timestamp } = JSON.parse(body);
      if (!aregolandId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregolandId erforderlich' }));
        return;
      }
      // 1137a: Auto-Reset-Signal für offline-Geräte beim nächsten Heartbeat.
      if (isAregolandIdTombstoned(aregolandId)) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_deleted' }));
        return;
      }
      // 1186d: Kinder-Konten dürfen niemals im Verzeichnis erscheinen — server-seitiger Riegel.
      const guardianRows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [aregolandId]);
      if (guardianRows.length && guardianRows[0].values.length) {
        const [g1, g2] = guardianRows[0].values[0];
        if (g1 || g2) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'child_not_discoverable' }));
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
        try { derivedDirId = await deriveAregolandIdFromJwk(publicKeyJwk); } catch { derivedDirId = null; }
        if (!aregolandIdSelfCertifies(derivedDirId, aregolandId)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'key_id_mismatch', message: 'Public-Key gehört nicht zu dieser Aregoland-ID' }));
          return;
        }
      }
      const dirDataToVerify = aregolandId + 'directory' + timestamp;
      const existingDirKey = db.exec(`SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [aregolandId]);
      const hasDirKey = existingDirKey.length && existingDirKey[0].values.length && existingDirKey[0].values[0][0];
      let dirValid = false;
      if (publicKeyJwk) {
        dirValid = await verifyEcdsaSignatureWithJwk(publicKeyJwk, signature, dirDataToVerify);
      } else if (hasDirKey) {
        dirValid = await verifyEcdsaSignature(aregolandId, signature, dirDataToVerify);
      }
      if (!dirValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Verzeichnis-Eintrag nicht vom Inhaber autorisiert' }));
        return;
      }
      db.run(
        `INSERT INTO user_directory (aregoland_id, display_name, first_name, last_name, nickname, public_key_jwk, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(aregoland_id) DO UPDATE SET
           display_name = excluded.display_name,
           first_name = excluded.first_name,
           last_name = excluded.last_name,
           nickname = excluded.nickname,
           public_key_jwk = COALESCE(excluded.public_key_jwk, user_directory.public_key_jwk),
           updated_at = excluded.updated_at`,
        [aregolandId, displayName ?? '', firstName ?? '', lastName ?? '', nickname ?? '', publicKeyJwk ? JSON.stringify(publicKeyJwk) : null, new Date().toISOString()]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── DELETE /directory — Nutzer aus dem Verzeichnis entfernen ────────────────
  if (req.method === 'DELETE' && req.url === '/directory') {
    try {
      const body = await readBody(req);
      const { aregolandId } = JSON.parse(body);
      if (!aregolandId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregolandId erforderlich' }));
        return;
      }
      db.run(`DELETE FROM user_directory WHERE aregoland_id = ?`, [aregolandId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── 1226b: GET /directory/public-key?aregoland_id=… — Public-Key für
  // Cross-Owner-Verschlüsselung. Sender braucht den ECDH-fähigen P-256-
  // Public-Key des Adressaten, um die PWCv1-Patient-Kopie zu wrappen.
  // Antwort enthält den JWK (als ECDSA registriert; Client re-importiert ihn
  // als ECDH-Key — gleiche Kurve, Web-Crypto erlaubt das).
  if (req.method === 'GET' && req.url?.startsWith('/directory/public-key')) {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams;
      const id = (params.get('aregoland_id') ?? '').trim();
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_required' }));
        return;
      }
      const rows = db.exec(
        `SELECT public_key_jwk, display_name FROM user_directory WHERE aregoland_id = ?`,
        [id],
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [pkRaw, displayName] = rows[0].values[0];
      if (!pkRaw) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_public_key' }));
        return;
      }
      let publicKeyJwk = null;
      try { publicKeyJwk = JSON.parse(pkRaw); } catch {}
      if (!publicKeyJwk) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'public_key_malformed' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        aregoland_id: id,
        display_name: displayName ? String(displayName) : '',
        public_key_jwk: publicKeyJwk,
      }));
    } catch (err) {
      console.error('[Directory-1226b] /directory/public-key:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'failed' }));
    }
    return;
  }

  // ── GET /directory?q=... — Öffentliche Profile suchen ───────────────────────
  if (req.method === 'GET' && req.url?.startsWith('/directory')) {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams;
      const q = (params.get('q') ?? '').trim();
      if (!q || q.length < 2) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ profiles: [] }));
        return;
      }
      const like = `%${q}%`;
      // Aufgabe 285: Kinder-/verwaltete Konten dürfen nie im öffentlichen
      // Verzeichnis auffindbar sein (Doku 2.5.2). Die Registrierung blockt sie
      // bereits (1186d), aber Konten, die vor diesem Riegel eingetragen wurden
      // oder über interne Schreibpfade (Profil-Update, WS-Auth) in
      // user_directory landen, müssen lese-seitig ausgeschlossen werden. Ein
      // Konto gilt als Kind, sobald ein Verwalter gesetzt ist — exakt dieselbe
      // Definition wie der Registrierungs-Riegel.
      const rows = db.exec(
        `SELECT aregoland_id, display_name, first_name, last_name, nickname
         FROM user_directory
         WHERE (aregoland_id LIKE ? OR display_name LIKE ? OR first_name LIKE ? OR last_name LIKE ? OR nickname LIKE ?)
           AND aregoland_id NOT IN (
             SELECT aregoland_id FROM user_auth
             WHERE (guardian_1 IS NOT NULL AND guardian_1 != '')
                OR (guardian_2 IS NOT NULL AND guardian_2 != '')
           )
         LIMIT 20`,
        [like, like, like, like, like]
      );
      const profiles = (rows[0]?.values ?? []).map(r => ({
        aregolandId: r[0], displayName: r[1], firstName: r[2], lastName: r[3], nickname: r[4],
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
      const { spaceId, spaceName, role, founderId, founderName, expiresAt, singleUse } = JSON.parse(body);
      if (!spaceId || !founderId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'spaceId, founderId erforderlich' }));
        return;
      }
      const code = generateCode();
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO invite_registry (short_code, space_id, space_name, role, founder_id, founder_name, created_at, last_heartbeat, expires_at, single_use)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [code, spaceId, spaceName ?? '', role ?? 'member', founderId, founderName ?? '', now, now, expiresAt ?? null, singleUse ? 1 : 0]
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
        `SELECT space_id, space_name, role, founder_id, founder_name, expires_at, single_use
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
      const invite = { spaceId: r[0], spaceName: r[1], role: r[2], founderId: r[3], founderName: r[4] };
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
  //   aregoland_id    — Pflicht (sekundärer Rate-Limit-Schlüssel, frei wählbar,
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

      const raw = await readBinaryBody(req, 20 * 1024 * 1024); // 20 MB inkl. base64-Overhead
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const { message, aregoland_id, issue_number, version, platform, locale, labels, screenshots } = payload;
      if (!message || !aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'message und aregoland_id erforderlich' }));
        return;
      }

      // Rate-Limiting: max 5 Nachrichten pro 10 Sekunden pro Aregoland-ID
      const now = Date.now();
      const timestamps = (supportRateLimit.get(aregoland_id) ?? []).filter(t => t > now - 10_000);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      timestamps.push(now);
      supportRateLimit.set(aregoland_id, timestamps);

      if (!FORGEJO_SUPPORT_BOT_TOKEN) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forgejo_token_missing' }));
        return;
      }

      const authHeaders = {
        'Authorization': `token ${FORGEJO_SUPPORT_BOT_TOKEN}`,
        'Accept': 'application/json',
      };
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}`;

      const supportFooter = () => {
        const parts = [];
        if (version) parts.push(`Version ${version}`);
        if (platform) parts.push(platform);
        if (locale) parts.push(locale);
        return `\n\n— Aregoland Support${parts.length ? ' · ' + parts.join(' · ') : ''}`;
      };

      // Schritt 1: Issue anlegen ODER bestehendes übernehmen
      let issueNumber = Number.isInteger(issue_number) && issue_number > 0 ? issue_number : null;
      let htmlUrl = null;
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
      }

      // Schritt 2: Screenshots als Issue-Assets hochladen, Markdown sammeln
      const attachmentLines = [];
      if (Array.isArray(screenshots) && screenshots.length) {
        const maxPerFile = 5 * 1024 * 1024;
        for (const s of screenshots.slice(0, 5)) {
          if (!s || typeof s.dataBase64 !== 'string') continue;
          const buf = Buffer.from(s.dataBase64, 'base64');
          if (buf.length === 0 || buf.length > maxPerFile) continue;
          const filename = sanitizeFilename(s.filename || 'screenshot.png');
          const ct = typeof s.contentType === 'string' && s.contentType.startsWith('image/') ? s.contentType : 'image/png';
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
            attachmentLines.push(`![${filename}](${asset.browser_download_url})`);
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
        // html_url des Issues nachladen für die Rückantwort
        const iRes = await fetch(`${repoUrl}/issues/${issueNumber}`, { headers: authHeaders });
        if (iRes.ok) { htmlUrl = (await iRes.json()).html_url; }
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
      }));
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
      const repoUrl = `${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}`;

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
    if (!delivered) storePending(`inbox:${gruenderId}`, Buffer.from(msg));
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
      db.run(
        `UPDATE space_url_requests SET status = 'rejected', rejection_reason = ?, updated_at = ? WHERE id = ?`,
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

  // ── GET /whoami/:aregoland_id — Server als einzige Wahrheitsquelle ──────────────
  // Aufgabe 280: Sensible Felder (guardian_1/2, is_child, linked_children inkl.
  // Kind-Klarnamen/Spitznamen) gibt der Endpoint NUR gegen einen Eigentümer-
  // Nachweis heraus. Ohne gültige Signatur liefert er ausschließlich unsensible
  // Konto-Felder (FSK, Anruf-Einstellungen). Der Nachweis ist eine ECDSA-Signatur
  // über `<aregoland_id>whoami<ts>` (gleiche Bauart wie die anderen signierten
  // Endpoints): geprüft gegen den Verzeichnis-Schlüssel ODER — für IDs, die nicht
  // im Verzeichnis stehen (Kinder, 1186d) — gegen einen mitgelieferten Public-Key,
  // dessen Fingerabdruck die ID ergibt (deriveAregolandIdFromJwk, selbst-zertifizierend).
  const whoamiMatch = req.method === 'GET' && req.url?.match(/^\/whoami\/([^/?]+)(?:\?(.*))?$/);
  if (whoamiMatch) {
    try {
      const aregolandId = decodeURIComponent(whoamiMatch[1]);
      // 1137a: getombstonete IDs sofort als 410 — Client triggert Auto-Reset.
      if (isAregolandIdTombstoned(aregolandId)) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'account_deleted' }));
        return;
      }
      const rows = db.exec(`SELECT fsk_stufe, guardian_1, guardian_2, nickname_self_edit, guardian_settings_allowed, calls_enabled, max_call_participants FROM user_auth WHERE aregoland_id = ?`, [aregolandId]);
      if (!rows.length || !rows[0].values.length) {
        // Konto nie existent (z.B. WS-Auth-Insert wurde verpasst) — 404 für normalen Fall.
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [ownFsk, guardian_1, guardian_2, nickname_self_edit, guardian_settings_allowed, calls_enabled, max_call_participants] = rows[0].values[0];
      // Aufgabe 36: FSK ist kontoweit — höchsten Wert über alle verknüpften Geräte melden.
      const fsk_stufe = Math.max(typeof ownFsk === 'number' ? ownFsk : 0, getAccountFsk(aregolandId));
      const is_child = !!(guardian_1 || guardian_2);

      // Aufgabe 280: Eigentümer-Nachweis prüfen. ts MUSS frisch sein (±5 min, gegen
      // Replay) und über exakt den gesendeten ts-String mit-signiert.
      let isOwner = false;
      const qs = new URLSearchParams(whoamiMatch[2] || '');
      const sig = qs.get('sig');
      const ts = qs.get('ts');
      const tsNum = ts != null ? Number(ts) : NaN;
      if (sig && ts && Number.isFinite(tsNum) && Math.abs(Date.now() - tsNum) <= 5 * 60 * 1000) {
        const dataToVerify = aregolandId + 'whoami' + ts;
        // 1) Verzeichnis-Schlüssel (volle Stärke, für Erwachsene/Geräte im Directory).
        if (await verifyEcdsaSignature(aregolandId, sig, dataToVerify)) {
          isOwner = true;
        } else {
          // 2) Selbst-zertifizierender Public-Key (Kinder stehen NIE im Verzeichnis,
          //    1186d). Der mitgelieferte Key muss zur Aregoland-ID hashen, sonst
          //    zählt die Signatur nicht — analog zu /child-link.
          const pubkeyRaw = qs.get('pubkey');
          if (pubkeyRaw) {
            try {
              const jwk = JSON.parse(pubkeyRaw);
              const derived = await deriveAregolandIdFromJwk(jwk);
              // Aufgabe 283: Voll-Prüfung gegen den Anker, sobald er existiert —
              // ein 48-Bit-Kollisions-Schlüssel mit passendem ID-Hash wird
              // abgewiesen. Ohne Anker gilt Vertrauen-beim-Erstkontakt; nach
              // erfolgreichem Nachweis wird der Anker gesetzt (erster-gewinnt).
              if (aregolandIdSelfCertifies(derived, aregolandId)
                && keyAllowedByAnchor(aregolandId, jwk)
                && await verifyEcdsaSignatureWithJwk(jwk, sig, dataToVerify)) {
                isOwner = true;
                setIdentityKeyAnchorIfAbsent(aregolandId, jwk);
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
          `UPDATE user_auth SET letzter_heartbeat = ? WHERE aregoland_id = ?`,
          [new Date().toISOString(), aregolandId]
        );
      } catch {}

      // Unsensible Basis-Antwort — immer (FSK + Konto-Einstellungen, keine PII).
      const payload = {
        aregoland_id: aregolandId,
        fsk_stufe,
        nickname_self_edit: !!nickname_self_edit,
        guardian_settings_allowed: guardian_settings_allowed === null ? true : !!guardian_settings_allowed,
        calls_enabled: !!calls_enabled,
        max_call_participants: max_call_participants ?? 2,
      };

      if (isOwner) {
        // Sensible Felder NUR an den nachgewiesenen Eigentümer (= zugleich der
        // Verwalter, der über seine eigene ID seine Kinderliste lädt).
        // Verknüpfte Kinder inkl. Namen aus user_directory. Aufgabe 79: gegen ALLE
        // verknüpften Geräte desselben EUDI-Hashes matchen, damit jedes Gerät
        // desselben Menschen seine Kinder sieht.
        const guardianIds = [...getLinkedAregolandIds(aregolandId)];
        const guardianPlaceholders = guardianIds.map(() => '?').join(',');
        // Aufgabe 154f: zusätzlich den verankerten P-256-Public-Key des Kindes
        // (identity_key_anchors, Aufgabe 283) mitliefern. Der Verwalter braucht
        // ihn, um die Einstellungs-Payload Ende-zu-Ende fürs Kind zu
        // verschlüsseln. Kinder stehen nicht im durchsuchbaren user_directory —
        // der Anker ist die einzige Quelle. Nur an den signierten Verwalter (der
        // Pfad hier ist bereits die sensible, signaturgeprüfte Verzweigung).
        const childRows = db.exec(
          `SELECT ua.aregoland_id, ua.fsk_stufe, ua.nickname_self_edit,
                  COALESCE(ud.first_name, '') AS first_name,
                  COALESCE(ud.last_name, '') AS last_name,
                  COALESCE(ud.nickname, '') AS nickname,
                  COALESCE(ud.display_name, '') AS display_name,
                  ua.calls_enabled, ua.max_call_participants,
                  ika.public_key_jwk AS public_key_jwk
           FROM user_auth ua
           LEFT JOIN user_directory ud ON ud.aregoland_id = ua.aregoland_id
           LEFT JOIN identity_key_anchors ika ON ika.aregoland_id = ua.aregoland_id
           WHERE ua.guardian_1 IN (${guardianPlaceholders}) OR ua.guardian_2 IN (${guardianPlaceholders})`,
          [...guardianIds, ...guardianIds]
        );
        const linked_children = childRows.length ? childRows[0].values.map(r => {
          let publicKeyJwk = null;
          if (r[9]) { try { publicKeyJwk = JSON.parse(r[9]); } catch { publicKeyJwk = null; } }
          return {
            child_id: r[0], fsk_stufe: r[1], nickname_self_edit: !!r[2],
            firstName: r[3], lastName: r[4], nickname: r[5], displayName: r[6],
            calls_enabled: !!r[7], max_call_participants: r[8] ?? 2,
            public_key_jwk: publicKeyJwk,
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
      // Bevorzugt gegen den im Verzeichnis hinterlegten Schlüssel prüfen (volle
      // Stärke). Kinder stehen aber NIE im Verzeichnis (1186d) — dort dient die
      // selbst-zertifizierende Aregoland-ID als Anker: Der mitgelieferte Public-
      // Key muss zur child_id hashen, sonst zählt die Signatur nicht.
      const dirRows = db.exec(`SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [child_id]);
      const dirKey = (dirRows.length && dirRows[0].values.length) ? dirRows[0].values[0][0] : null;
      let valid = false;
      if (dirKey) {
        valid = await verifyEcdsaSignature(child_id, signature, dataToVerify);
      } else {
        if (!child_public_key_jwk) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'child_public_key_jwk erforderlich', message: 'Kein Verzeichnis-Eintrag — Public-Key des Kindes muss mitgeliefert werden' }));
          return;
        }
        let derivedId = null;
        try { derivedId = await deriveAregolandIdFromJwk(child_public_key_jwk); } catch { derivedId = null; }
        if (!aregolandIdSelfCertifies(derivedId, child_id)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'key_id_mismatch', message: 'Public-Key gehört nicht zu dieser Aregoland-ID' }));
          return;
        }
        // Aufgabe 283: Voll-Prüfung gegen den Anker. Im Normalfall hat das Kind
        // beim ersten WS-Login (vor jeder Verknüpfung) bereits einen Anker gesetzt,
        // der hier exakt geprüft wird — ein 48-Bit-Kollisions-Schlüssel mit
        // passendem ID-Hash wird trotzdem abgewiesen. Existiert ausnahmsweise noch
        // kein Anker, gilt Vertrauen-beim-Erstkontakt und der Anker wird gesetzt.
        if (!keyAllowedByAnchor(child_id, child_public_key_jwk)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'key_anchor_mismatch', message: 'Public-Key weicht vom verankerten Schlüssel dieser Aregoland-ID ab' }));
          return;
        }
        valid = await verifyEcdsaSignatureWithJwk(child_public_key_jwk, signature, dataToVerify);
        if (valid) setIdentityKeyAnchorIfAbsent(child_id, child_public_key_jwk);
      }
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'Verknüpfung nicht vom Kind autorisiert' }));
        return;
      }
      // Aktuellen Verwalter-Status prüfen
      const existing = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [child_id]);
      if (!existing.length || !existing[0].values.length) {
        // Kind hat noch keinen user_auth Eintrag — anlegen
        const now = new Date().toISOString();
        db.run(`INSERT INTO user_auth (aregoland_id, guardian_1, fsk_stufe, letzter_heartbeat) VALUES (?, ?, 0, ?)`, [child_id, parent_id, now]);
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
          db.run(`UPDATE user_auth SET guardian_1 = ?, fsk_stufe = 0 WHERE aregoland_id = ?`, [parent_id, child_id]);
        } else {
          db.run(`UPDATE user_auth SET guardian_2 = ?, fsk_stufe = 0 WHERE aregoland_id = ?`, [parent_id, child_id]);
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
      if (!childDelivered) storePending(`inbox:${child_id}`, Buffer.from(notifyChild));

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
      const rows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [child_id]);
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
      // Display-Name aus Vor-/Nachname
      const displayName = [firstName, lastName].filter(Boolean).join(' ') || '';
      // In user_directory speichern
      db.run(
        `INSERT INTO user_directory (aregoland_id, display_name, first_name, last_name, nickname, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(aregoland_id) DO UPDATE SET
           display_name = excluded.display_name,
           first_name = excluded.first_name,
           last_name = excluded.last_name,
           nickname = excluded.nickname,
           updated_at = excluded.updated_at`,
        [child_id, displayName, firstName ?? '', lastName ?? '', nickname ?? '', new Date().toISOString()]
      );

      // Kind per WebSocket benachrichtigen
      const notify = JSON.stringify({ type: 'child_profile_updated', firstName, lastName, nickname });
      const childSockets = onlineUsers.get(child_id);
      let delivered = false;
      if (childSockets) {
        for (const ws of childSockets) { if (ws.readyState === 1) { ws.send(notify); delivered = true; } }
      }
      if (!delivered) storePending(`inbox:${child_id}`, Buffer.from(notify));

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
      const { guardian_id, child_id, kategorie, aktion, payload_encrypted, signature, timestamp } = JSON.parse(body);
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
      // Verwalter-Berechtigung prüfen
      const rows = db.exec(
        `SELECT guardian_1, guardian_2, fsk_stufe, guardian_settings_allowed FROM user_auth WHERE aregoland_id = ?`,
        [child_id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2, kindFsk, einstellungenErlaubt] = rows[0].values[0];
      if (!isGuardianMatch(guardian_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian' }));
        return;
      }
      if (!einstellungenErlaubt) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'guardian_settings_disabled', message: 'Kind hat Verwalter-Einstellungen deaktiviert' }));
        return;
      }
      // FSK-Kategorie: Aregoland-Linie (Aufgabe 1289) — der Verwalter hebt
      // FSK nicht für das Kind hoch. Das Kind bestätigt seine Stufe selbst
      // über /fsk/eudi-upgrade (heute Mock, später EUDI-Wallet). Der alte
      // Verwalter-Pfad war auch vorher schon tot (validierte, schrieb nie
      // fsk_stufe). Wir lehnen den Aufruf jetzt klar ab.
      if (kategorie === 'fsk') {
        // Referenz auf kindFsk: bewusst unbenutzt, weil keine Hochstufung erlaubt.
        void kindFsk;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'fsk_not_supported_via_guardian',
          message: 'FSK-Hochstufung läuft über /fsk/eudi-upgrade durch das Kind selbst.',
        }));
        return;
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
      if (!delivered && payload_encrypted) {
        // Offline → in Sync-Queue (max 50 Einträge, FIFO)
        db.run(
          `INSERT INTO guardian_settings_sync (child_id, guardian_id, settings_kategorie, payload_encrypted, erstellt_am) VALUES (?, ?, ?, ?, ?)`,
          [child_id, guardian_id, kategorie, payload_encrypted, now]
        );
        // FIFO: älteste löschen wenn > 50
        db.run(
          `DELETE FROM guardian_settings_sync WHERE child_id = ? AND id NOT IN (SELECT id FROM guardian_settings_sync WHERE child_id = ? ORDER BY id DESC LIMIT 50)`,
          [child_id, child_id]
        );
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, audit_id: auditId, delivered }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /child-settings/approve-contact — Verwalter genehmigt fremden Kontakt (1186e/4.9) ──
  // Verwalter-Inbox-Approve-Flow: Eltern sehen in FamilyTab eine fremde Anfrage an ihr
  // Kind, drücken „Annehmen" → signierter POST hierher → Server pusht den genehmigten
  // Kontakt ans Kind-Gerät (WS oder Offline-Queue). Kind speichert Kontakt + markiert
  // ihn als guardian-approved (`aregoland_guardian_approved`), wodurch der 4.9-Hardlock
  // ihn durchlässt. Ein "Reject" läuft rein lokal auf dem Eltern-Gerät (kein Endpoint
  // nötig — die Anfrage wird nur aus der Eltern-Inbox entfernt, das Kind hatte sie nie).
  if (req.method === 'POST' && req.url === '/child-settings/approve-contact') {
    try {
      const body = await readBody(req);
      const { parent_id, child_id, contact_aregoland_id, contact_display_name, contact_public_key_jwk, call_permit, signature, timestamp } = JSON.parse(body);
      if (!parent_id || !child_id || !contact_aregoland_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'parent_id, child_id, contact_aregoland_id, signature, timestamp erforderlich' }));
        return;
      }
      // Timestamp-Validierung (max 5 Min alt)
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // ECDSA-Signaturverifikation des Verwalters
      const dataToVerify = child_id + 'approve_contact' + contact_aregoland_id + timestamp;
      const valid = await verifyEcdsaSignature(parent_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Verwalter-Berechtigung prüfen — parent_id muss guardian_1 oder guardian_2 des Kindes sein
      const rows = db.exec(
        `SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`,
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
      // Rate Limiting (gemeinsamer Topf mit anderen Verwalter-Aktionen)
      const rateCheck = checkGuardianRateLimit(parent_id, 'contact_approval');
      if (!rateCheck.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: rateCheck.reason }));
        return;
      }
      // Audit-Log
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [parent_id, child_id, ('approve_contact:' + contact_aregoland_id).slice(0, 100), 'contact_approval', now]
      );
      const auditId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
      // Zustellung ans Kind: WS oder Offline-Queue.
      // 297: Die Verwalter-Signatur (parent_id + signature + timestamp) wird ans
      // Kind-Gerät durchgereicht. Das Kind prüft sie gegen den Public-Key seines
      // Verwalters, bevor es den Kontakt als genehmigt markiert — der offene
      // Inbox-WS-Relay authentifiziert den Absender nicht, also ist die
      // Signatur die einzige Echtheitsgarantie am Kind-Gerät. dataToVerify am
      // Kind = child_id + 'approve_contact' + contact_aregoland_id + timestamp.
      const contactPayload = JSON.stringify({
        contact_aregoland_id,
        contact_display_name: contact_display_name ?? '',
        contact_public_key_jwk: contact_public_key_jwk ?? null,
        parent_id,
        child_id,
        signature,
        timestamp,
      });
      const notify = JSON.stringify({
        type: 'child_contact_approved',
        parent_id,
        child_id,
        contact_aregoland_id,
        contact_display_name: contact_display_name ?? '',
        contact_public_key_jwk: contact_public_key_jwk ?? null,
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
      if (!delivered) {
        // Offline → Sync-Queue mit Kategorie 'contact_approved'; payload = JSON-Kontaktdaten.
        // Kind holt beim nächsten auth_ok via GET /child-settings/pending/:child_id ab.
        db.run(
          `INSERT INTO guardian_settings_sync (child_id, guardian_id, settings_kategorie, payload_encrypted, erstellt_am) VALUES (?, ?, ?, ?, ?)`,
          [child_id, parent_id, 'contact_approved', contactPayload, now]
        );
        // FIFO max 50 Einträge pro Kind
        db.run(
          `DELETE FROM guardian_settings_sync WHERE child_id = ? AND id NOT IN (SELECT id FROM guardian_settings_sync WHERE child_id = ? ORDER BY id DESC LIMIT 50)`,
          [child_id, child_id]
        );
      }
      // ── Anruf-Erlaubnis-Schein zusätzlich ans Anrufer-Gerät ausliefern (84a) ──
      // Der Verwalter signiert beim Freigeben einen Schein „Kontakt darf Kind
      // anklingeln". Der Server reicht ihn NUR an den Kontakt durch (online via WS,
      // offline via delete-on-deliver-Puffer) — er speichert KEINE Kontaktliste und
      // prüft die Unterschrift erst beim Anruf (POST /push/call). Light-Check: der
      // Schein muss zu genau diesem Kind+Kontakt gehören und vom Verwalter stammen.
      if (call_permit && typeof call_permit === 'object'
          && call_permit.child === child_id
          && call_permit.contact === contact_aregoland_id
          && call_permit.guardian === parent_id) {
        const permitNotify = JSON.stringify({
          type: 'call_permit_granted',
          child_id,
          contact_aregoland_id,
          permit: call_permit,
        });
        let permitDelivered = false;
        for (const cid of getLinkedAregolandIds(contact_aregoland_id)) {
          const socks = onlineUsers.get(cid);
          if (socks) {
            for (const ws2 of socks) {
              if (ws2.readyState === 1) { ws2.send(permitNotify); permitDelivered = true; }
            }
          }
        }
        if (!permitDelivered) {
          db.run(
            `INSERT INTO pending_call_permits (contact_id, payload, created_at) VALUES (?, ?, ?)`,
            [contact_aregoland_id, permitNotify, Date.now()]
          );
          // FIFO max 20 unzugestellte Scheine pro Kontakt
          db.run(
            `DELETE FROM pending_call_permits WHERE contact_id = ? AND id NOT IN (SELECT id FROM pending_call_permits WHERE contact_id = ? ORDER BY id DESC LIMIT 20)`,
            [contact_aregoland_id, contact_aregoland_id]
          );
        }
      }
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
        `SELECT guardian_1, guardian_2, fsk_stufe FROM user_auth WHERE aregoland_id = ?`,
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

  // ── POST /child-settings/self-determination — Kind deaktiviert Verwalter-Zugriff (ab FSK 16) ──
  if (req.method === 'POST' && req.url === '/child-settings/self-determination') {
    try {
      const body = await readBody(req);
      const { child_id, guardian_settings_allowed, signature, timestamp } = JSON.parse(body);
      if (!child_id || guardian_settings_allowed === undefined || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id, guardian_settings_allowed, signature, timestamp erforderlich' }));
        return;
      }
      // ECDSA-Signaturverifikation des Kindes
      const valid = await verifyEcdsaSignature(child_id, signature, child_id + 'self_determination' + timestamp);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // FSK prüfen: >= 16
      const rows = db.exec(`SELECT fsk_stufe, guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [child_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [fsk, v1, v2] = rows[0].values[0];
      if (fsk < 16) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'fsk_zu_niedrig', message: 'Selbstbestimmung erst ab FSK 16' }));
        return;
      }
      const erlaubt = guardian_settings_allowed ? 1 : 0;
      db.run(`UPDATE user_auth SET guardian_settings_allowed = ? WHERE aregoland_id = ?`, [erlaubt, child_id]);
      // Audit-Log
      const now = new Date().toISOString();
      const auditAktion = erlaubt ? 'activated' : 'deactivated';
      db.run(
        `INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`,
        [child_id, child_id, auditAktion, 'guardian_access', now]
      );
      // Verwalter benachrichtigen
      const notify = JSON.stringify({
        type: 'guardian_access_changed',
        child_id,
        guardian_settings_allowed: !!erlaubt,
      });
      for (const parentId of [v1, v2].filter(Boolean)) {
        const parentSockets = onlineUsers.get(parentId);
        let delivered = false;
        if (parentSockets) {
          for (const ws of parentSockets) { if (ws.readyState === 1) { ws.send(notify); delivered = true; } }
        }
        if (!delivered) storePending(`inbox:${parentId}`, Buffer.from(notify));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── GET /child-settings/pending/:child_id — Ausstehende Sync-Einträge abrufen + löschen ──
  const pendingMatch = req.method === 'GET' && req.url?.match(/^\/child-settings\/pending\/([^?]+)/);
  if (pendingMatch) {
    try {
      const kindId = decodeURIComponent(pendingMatch[1]);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const requesterId = url.searchParams.get('requester_id');
      const sig = url.searchParams.get('signature');
      const ts = url.searchParams.get('timestamp');
      if (!requesterId || !sig || !ts) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'requester_id, signature, timestamp erforderlich' }));
        return;
      }
      // Nur das Kind selbst darf ausstehende Einträge abholen
      if (requesterId !== kindId) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'access_denied', message: 'Nur das Kind selbst kann ausstehende Einträge abholen' }));
        return;
      }
      // ECDSA-Signaturverifikation
      const valid = await verifyEcdsaSignature(requesterId, sig, kindId + 'pending' + ts);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Ausstehende Einträge abrufen
      const syncRows = db.exec(
        `SELECT id, guardian_id, settings_kategorie, payload_encrypted, erstellt_am FROM guardian_settings_sync WHERE child_id = ? ORDER BY erstellt_am ASC`,
        [kindId]
      );
      const pending = syncRows.length ? syncRows[0].values.map(r => ({
        id: r[0], guardian_id: r[1], kategorie: r[2], payload_encrypted: r[3], erstellt_am: r[4],
      })) : [];
      // Sofort nach Abholung löschen (VG-1: DELETE, kein Soft-Delete)
      if (pending.length > 0) {
        const ids = pending.map(p => p.id);
        db.run(`DELETE FROM guardian_settings_sync WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ pending }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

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
        `SELECT fsk_stufe, guardian_1, guardian_2, guardian_settings_allowed FROM user_auth WHERE aregoland_id = ?`,
        [kindId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [fsk, v1, v2, einstellungenErlaubt] = rows[0].values[0];
      const isVerwalter = isGuardianMatch(requesterId, v1, v2);
      const isSelf = requesterId === kindId && fsk >= 12;
      if (!isVerwalter && !isSelf) {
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
      // Pending sync (verschlüsselt)
      const syncRows = db.exec(
        `SELECT id, guardian_id, settings_kategorie, payload_encrypted, erstellt_am FROM guardian_settings_sync WHERE child_id = ?`,
        [kindId]
      );
      const pendingSync = syncRows.length ? syncRows[0].values.map(r => ({
        id: r[0], guardian_id: r[1], kategorie: r[2], payload_encrypted: r[3], erstellt_am: r[4],
      })) : [];

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        export: {
          child_id: kindId,
          export_zeitstempel: now,
          guardian_relations: guardianRelations,
          einstellungen_erlaubt: !!einstellungenErlaubt,
          fsk_stufe: fsk,
          audit_log: auditLog,
          pending_sync: pendingSync,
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
        `SELECT fsk_stufe, guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`,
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
      // Art. 17: Ohne Vorbehalt löschen — keine Aufbewahrungspflicht
      db.run(`DELETE FROM guardian_audit_log WHERE child_id = ?`, [kindId]);
      db.run(`DELETE FROM guardian_settings_sync WHERE child_id = ?`, [kindId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deleted: { audit_log: true, settings_sync: true } }));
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
      const rows = db.exec(`SELECT fsk_stufe, nickname_self_edit, guardian_1, guardian_2, guardian_settings_allowed, calls_enabled, max_call_participants FROM user_auth WHERE aregoland_id = ?`, [childId]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const [fsk_stufe, nickname_self_edit, v1, v2, einstellungen_erlaubt, calls_enabled, max_call_participants] = rows[0].values[0];
      // Zugriffsprüfung: Inhaber selbst, Verwalter des Ziels, ODER ein Kind,
      // dessen Verwalter das Ziel ist (FamilyTab zeigt dem Kind den
      // Verwalter-Namen — Ziel ist dann ein Verwalter des Anfragenden).
      const isSelf = requesterId === childId;
      const isVerwalter = isGuardianMatch(requesterId, v1, v2);
      let isTargetMyVerwalter = false;
      if (!isSelf && !isVerwalter) {
        const reqRows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [requesterId]);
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
      // Profil-Daten aus user_directory laden
      const dirRows = db.exec(`SELECT first_name, last_name, nickname, display_name FROM user_directory WHERE aregoland_id = ?`, [childId]);
      const dir = dirRows.length && dirRows[0].values.length ? dirRows[0].values[0] : ['', '', '', ''];
      // Datensparsamkeit (285): Fall (c) — der Anfragende ist ein Kind, das nur
      // den Namen seines Verwalters anzeigt. Dann ausschließlich die Namensfelder
      // herausgeben, keine FSK-/guardian-/Anruf-Felder. Inhaber und Verwalter
      // erhalten weiterhin den vollen Satz.
      if (isTargetMyVerwalter) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          firstName: dir[0] ?? '', lastName: dir[1] ?? '', displayName: dir[3] ?? '',
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        fsk_stufe,
        nickname_self_edit: !!nickname_self_edit,
        guardian_settings_allowed: einstellungen_erlaubt === null ? true : !!einstellungen_erlaubt,
        guardian_1: v1, guardian_2: v2,
        calls_enabled: !!calls_enabled,
        max_call_participants: max_call_participants ?? 2,
        firstName: dir[0] ?? '', lastName: dir[1] ?? '', nickname: dir[2] ?? '', displayName: dir[3] ?? '',
      }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /child-settings — Verwalter setzt Kind-Einstellungen ──────────────
  if (req.method === 'POST' && req.url === '/child-settings') {
    try {
      const body = await readBody(req);
      const { child_id, parent_id, nickname_self_edit, calls_enabled, max_call_participants } = JSON.parse(body);
      if (!child_id || !parent_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_id und parent_id erforderlich' }));
        return;
      }
      // Verwalter-Check
      const rows = db.exec(`SELECT guardian_1, guardian_2, fsk_stufe FROM user_auth WHERE aregoland_id = ?`, [child_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'child_not_found' }));
        return;
      }
      const [v1, v2, fsk] = rows[0].values[0];
      if (!isGuardianMatch(parent_id, v1, v2)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_guardian' }));
        return;
      }
      // Ab FSK 16 kann der Toggle nicht mehr gesetzt werden
      if (fsk >= 16) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'fsk_16_plus', message: 'Ab FSK 16 darf das Kind den Spitznamen immer selbst ändern' }));
        return;
      }
      if (nickname_self_edit !== undefined) {
        db.run(`UPDATE user_auth SET nickname_self_edit = ? WHERE aregoland_id = ?`, [nickname_self_edit ? 1 : 0, child_id]);
      }
      if (calls_enabled !== undefined) {
        db.run(`UPDATE user_auth SET calls_enabled = ? WHERE aregoland_id = ?`, [calls_enabled ? 1 : 0, child_id]);
      }
      if (max_call_participants !== undefined) {
        // Verwalter-Cap kann zwischen 2 und dem globalen Mesh-Cap (Aufgabe 25)
        // liegen — größer wäre wirkungslos, weil der Server beim Join ohnehin
        // mit dem globalen Cap gated.
        const val = Math.max(2, Math.min(MAX_SPACE_CALL_PARTICIPANTS, parseInt(max_call_participants) || 2));
        db.run(`UPDATE user_auth SET max_call_participants = ? WHERE aregoland_id = ?`, [val, child_id]);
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
      const { aregoland_id, verified_age, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!aregoland_id || !verified_age || typeof verified_age !== 'number') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id und verified_age (Zahl) erforderlich' }));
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
      const dataToVerify = aregoland_id + 'eudi_upgrade' + verified_age + timestamp;
      const dirRows = db.exec(`SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [aregoland_id]);
      const dirKey = (dirRows.length && dirRows[0].values.length) ? dirRows[0].values[0][0] : null;
      let sigValid = false;
      if (dirKey) {
        sigValid = await verifyEcdsaSignature(aregoland_id, signature, dataToVerify);
      } else {
        if (!public_key_jwk) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'public_key_jwk erforderlich', message: 'Kein Verzeichnis-Eintrag — Public-Key muss mitgeliefert werden' }));
          return;
        }
        let derivedId = null;
        try { derivedId = await deriveAregolandIdFromJwk(public_key_jwk); } catch { derivedId = null; }
        if (!aregolandIdSelfCertifies(derivedId, aregoland_id)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'key_id_mismatch', message: 'Public-Key gehört nicht zu dieser Aregoland-ID' }));
          return;
        }
        sigValid = await verifyEcdsaSignatureWithJwk(public_key_jwk, signature, dataToVerify);
      }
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
      const rows = db.exec(`SELECT fsk_stufe, guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [aregoland_id]);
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
      db.run(`UPDATE user_auth SET fsk_stufe = ? WHERE aregoland_id = ?`, [newFsk, aregoland_id]);
      // Aufgabe 36: FSK ist kontoweit — Hochstufung auf alle verknüpften Geräte
      // verteilen (DB-Zeilen anheben + Live-Push an gerade online Geräte).
      const eudiHashForFskSync = findEudiHashForAregolandId(aregoland_id);
      if (eudiHashForFskSync) propagateFskToAccount(eudiHashForFskSync, newFsk, aregoland_id);
      // Ab FSK 16: nickname_self_edit wird irrelevant, aber setzen wir auf 1
      if (newFsk >= 16) {
        db.run(`UPDATE user_auth SET nickname_self_edit = 1 WHERE aregoland_id = ?`, [aregoland_id]);
      }

      const guardians = [v1, v2].filter(Boolean);

      // ── FSK 18: KEINE automatische Loslösung mehr ──────────────────────
      // Früher kappte der Server bei FSK 18 die Verwalter-Verknüpfung sofort
      // (guardian_1/2 = NULL). Ein Kind (oder ein Fremder mit der Kind-ID)
      // konnte sich damit per Knopfdruck aus der Aufsicht lösen. Ein Kind löst
      // sich NICHT im Alleingang aus der Aufsicht — die Loslösung ist ein
      // eigener, bewusster Schritt und braucht eine signierte Verwalter-
      // Zustimmung (Eltern-Quittung). Die FSK-Stufe steigt hier, die
      // Verwalter-Verknüpfung bleibt unangetastet. Verwalter werden nur über
      // die Hochstufung informiert (bei FSK 18: Volljährigkeit erreicht).
      for (const parentId of guardians) {
        const notify = JSON.stringify({ type: 'child_fsk_upgraded', child_id: aregoland_id, new_fsk: newFsk });
        const parentSockets = onlineUsers.get(parentId);
        let delivered = false;
        if (parentSockets) {
          for (const ws of parentSockets) { if (ws.readyState === 1) { ws.send(notify); delivered = true; } }
        }
        if (!delivered) storePending(`inbox:${parentId}`, Buffer.from(notify));
      }


      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, changed: true, fsk_stufe: newFsk, detached: false }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /eudi/register — EUDI-Hash mit Arego-ID verknüpfen (ARE-305) ──────
  // Sub e Phase 2 (1074a): optional `attestation` + `key_material` für die
  // erste Geräte-Verknüpfung (sonst kennt der Server bei WebAuthn-Registrierungen
  // bis zum nächsten /identity/link kein Hardware-Material).
  if (req.method === 'POST' && req.url === '/eudi/register') {
    try {
      const body = await readBody(req);
      const { aregoland_id, eudi_hash, attestation, key_material, hardware_security_level, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!aregoland_id || !eudi_hash) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id und eudi_hash erforderlich' }));
        return;
      }
      // 1137a: getombstonete IDs nicht resurrecten — Client soll Auto-Reset machen.
      if (isAregolandIdTombstoned(aregoland_id)) {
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
      const regDataToVerify = aregoland_id + 'eudi_register' + normalized + timestamp;
      const regDirRows = db.exec(`SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [aregoland_id]);
      const regDirKey = (regDirRows.length && regDirRows[0].values.length) ? regDirRows[0].values[0][0] : null;
      let regValid = false;
      if (regDirKey) {
        regValid = await verifyEcdsaSignature(aregoland_id, signature, regDataToVerify);
      } else {
        if (!public_key_jwk) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'public_key_jwk erforderlich', message: 'Kein Verzeichnis-Eintrag — Public-Key muss mitgeliefert werden' }));
          return;
        }
        let regDerivedId = null;
        try { regDerivedId = await deriveAregolandIdFromJwk(public_key_jwk); } catch { regDerivedId = null; }
        if (!aregolandIdSelfCertifies(regDerivedId, aregoland_id)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'key_id_mismatch', message: 'Public-Key gehört nicht zu dieser Aregoland-ID' }));
          return;
        }
        regValid = await verifyEcdsaSignatureWithJwk(public_key_jwk, signature, regDataToVerify);
      }
      if (!regValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature', message: 'EUDI-Registrierung nicht vom Inhaber autorisiert' }));
        return;
      }

      // Prüfen ob dieser Hash bereits einem anderen Nutzer zugeordnet ist
      const existing = db.exec(
        `SELECT aregoland_id FROM user_auth WHERE eudi_hash = ? AND aregoland_id != ?`,
        [normalized, aregoland_id]
      );
      if (existing.length && existing[0].values.length) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash_conflict', existing_aregoland_id: existing[0].values[0][0] }));
        return;
      }

      // Hash speichern (user_auth Eintrag muss existieren)
      const now = new Date().toISOString();
      const rows = db.exec(`SELECT aregoland_id FROM user_auth WHERE aregoland_id = ?`, [aregoland_id]);
      if (!rows.length || !rows[0].values.length) {
        // Nutzer hat noch keinen user_auth Eintrag — anlegen
        db.run(
          `INSERT INTO user_auth (aregoland_id, eudi_hash, letzter_heartbeat) VALUES (?, ?, ?)`,
          [aregoland_id, normalized, now]
        );
      } else {
        db.run(`UPDATE user_auth SET eudi_hash = ? WHERE aregoland_id = ?`, [normalized, aregoland_id]);
      }
      // Spiegeln in eudi_identity_link — Erst-Registrierung ist primär, nicht abgespalten
      const attestationValue = typeof attestation === 'string' && attestation.length > 0
        ? attestation.slice(0, 4096) : null;
      const keyMaterialValue = ['software', 'hardware-webauthn', 'hardware-android'].includes(key_material)
        ? key_material : null;
      const securityLevelValue = normalizeHardwareSecurityLevel(hardware_security_level);
      const attestationVerified = attestationValue && keyMaterialValue
        ? validateAttestationFormat(keyMaterialValue, attestationValue) ? 1 : 0
        : 0;
      const linkExists = db.exec(
        `SELECT 1 FROM eudi_identity_link WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, aregoland_id]
      );
      if (!linkExists.length || !linkExists[0].values.length) {
        const existingPrimary = db.exec(
          `SELECT 1 FROM eudi_identity_link
           WHERE eudi_hash = ? AND is_primary = 1 AND is_separated = 0 LIMIT 1`,
          [normalized]
        );
        const isPrimary = !(existingPrimary.length && existingPrimary[0].values.length) ? 1 : 0;
        // Aufgabe 1138: neuer EUDI-Hash → Lifetime-Counter +1 (nur beim ersten Auftauchen).
        if (isPrimary === 1) bumpLifetimeCounter('eudi_hashes_total_linked', 1);
        db.run(
          `INSERT INTO eudi_identity_link
             (eudi_hash, aregoland_id, is_primary, is_separated, device_name, created_at, last_seen_at, attestation, key_material, attestation_verified, hardware_security_level)
           VALUES (?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?)`,
          [normalized, aregoland_id, isPrimary, now, now, attestationValue, keyMaterialValue, attestationVerified, securityLevelValue]
        );
      } else if (attestationValue || keyMaterialValue || securityLevelValue) {
        // Existierende Zeile updaten falls jetzt erstmals Attestation/Material/Level vorliegt
        db.run(
          `UPDATE eudi_identity_link SET
             attestation = COALESCE(?, attestation),
             key_material = COALESCE(?, key_material),
             attestation_verified = CASE WHEN ? IS NOT NULL THEN ? ELSE attestation_verified END,
             hardware_security_level = COALESCE(?, hardware_security_level),
             last_seen_at = ?
           WHERE eudi_hash = ? AND aregoland_id = ?`,
          [attestationValue, keyMaterialValue, attestationValue, attestationVerified, securityLevelValue, now, normalized, aregoland_id]
        );
      } else {
        touchIdentityLastSeen(normalized, aregoland_id);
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

      // Primäre nicht-abgespaltene ID als Recovery-Ziel wählen.
      // Fallback: legacy user_auth.eudi_hash (für Pre-Migration-Konten).
      let primaryRow = linked.find(l => l.is_primary && !l.is_separated)
        ?? linked.find(l => !l.is_separated);
      let aregolandId = primaryRow?.aregoland_id;

      if (!aregolandId) {
        const legacy = db.exec(
          `SELECT aregoland_id FROM user_auth WHERE eudi_hash = ?`,
          [normalized]
        );
        if (legacy.length && legacy[0].values.length) {
          aregolandId = legacy[0].values[0][0];
        }
      }

      if (!aregolandId) {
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
         FROM user_auth WHERE aregoland_id = ?`,
        [aregolandId]
      );
      const [fskStufe, v1, v2, callsEnabled, maxCallParticipants] =
        rows.length && rows[0].values.length ? rows[0].values[0] : [6, null, null, 1, 2];

      // Profildaten aus user_directory laden (falls vorhanden)
      const dirRows = db.exec(
        `SELECT display_name, first_name, last_name, nickname, public_key_jwk
         FROM user_directory WHERE aregoland_id = ?`,
        [aregolandId]
      );
      const profile = dirRows.length && dirRows[0].values.length
        ? { displayName: dirRows[0].values[0][0], firstName: dirRows[0].values[0][1],
            lastName: dirRows[0].values[0][2], nickname: dirRows[0].values[0][3],
            publicKeyJwk: dirRows[0].values[0][4] ? JSON.parse(dirRows[0].values[0][4]) : null }
        : null;

      // Online-Status pro verknüpfter ID — Client nutzt das für UI-Status
      const linkedWithOnline = linked.map(l => ({
        ...l,
        online: onlineUsers.has(l.aregoland_id) && onlineUsers.get(l.aregoland_id).size > 0,
      }));

      // Heartbeat aktualisieren
      db.run(`UPDATE user_auth SET letzter_heartbeat = ? WHERE aregoland_id = ?`,
        [new Date().toISOString(), aregolandId]);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        found: true,
        aregoland_id: aregolandId,
        fsk_level: fskStufe,
        profile,
        is_child: !!(v1 || v2),
        guardian_1: v1,
        guardian_2: v2,
        calls_enabled: !!callsEnabled,
        max_call_participants: maxCallParticipants ?? 2,
        linked_identities: linkedWithOnline,
      }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── Aufgabe 316e: GET /identity/id-taken?aregoland_id=… ──────────────────
  // Kollisionsprüfung bei der Konto-Erstellung. Die Aregoland-ID ist nur ein
  // 48-Bit-Fingerabdruck des Public-Keys (Audit 98/3.1, Geburtstagsparadoxon):
  // bei vielen Nutzern können zwei verschieden erzeugte Schlüsselpaare denselben
  // ID-Hash ergeben. Der Client würfelt eine frische ID lokal und fragt hier, ob
  // sie schon vergeben ist — bei `taken:true` erzeugt er ein neues Schlüsselpaar.
  // (Die größere Entropie-Erhöhung der ID selbst ist separat, verwandt mit 283.)
  // „Vergeben" = die ID steckt in einer der autoritativen Quellen: verankerter
  // Schlüssel (identity_key_anchors, permanent), Konto (user_auth), aktiver
  // Verzeichnis-Eintrag (user_directory) oder gelöscht/tombstoned. Eine
  // frisch erzeugte ID trifft auf keine dieser Quellen, außer es ist eine echte
  // Kollision mit einer fremden Identität.
  if (req.method === 'GET' && req.url?.startsWith('/identity/id-taken')) {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams;
      const id = (params.get('aregoland_id') ?? '').trim();
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_required' }));
        return;
      }
      const hits = (sql) => {
        const rows = db.exec(sql, [id]);
        return !!(rows.length && rows[0].values.length);
      };
      const taken =
        hits(`SELECT 1 FROM identity_key_anchors WHERE aregoland_id = ? LIMIT 1`) ||
        hits(`SELECT 1 FROM user_auth WHERE aregoland_id = ? LIMIT 1`) ||
        hits(`SELECT 1 FROM user_directory WHERE aregoland_id = ? LIMIT 1`) ||
        isAregolandIdTombstoned(id);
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
        online: onlineUsers.has(l.aregoland_id) && onlineUsers.get(l.aregoland_id).size > 0,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ linked_identities: linked }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /mls/account-devices — Konto→Geräte-Auflösung für MLS-Fanout (340a) ──
  // Body: { aregoland_ids: [...] }. Antwort: { accounts: { <input-id>: [<geräte-id>, …] } }.
  //
  // Warum: In Aregoland ist eine aregolandId genau EIN Gerät; mehrere Geräte
  // einer Person sind getrennte aregolandIds unter demselben eudi_hash
  // (eudi_identity_link). Ein Raum-Mitglied steht mit nur EINER aregolandId in
  // der Mitglieder-Liste — der MLS-Bootstrap muss aber alle Geräte des Kontos
  // als Leaf aufnehmen und je ein Welcome dorthin fanout-en. Diese Auflösung
  // (aregolandId → eudi_hash → Geschwister-aregolandIds) kann nur der Server,
  // weil der eudi_hash ein Wallet-Geheimnis ist, das ein anderes Mitglied nie hat.
  //
  // Datenschutz: Der eudi_hash verlässt den Server NICHT — zurück gehen nur die
  // Geräte-aregolandIds. Die Konto-Geräte-Verknüpfung muss der Bootstrapper aber
  // ohnehin erfahren (das KeyPackage-Credential trägt die Geräte-aregolandId);
  // die Verknüpfung ist dem client-seitigen MLS-Leaf-Aufbau inhärent. Abgespaltene
  // (`is_separated`) Geräte sind eigene Konten und werden NICHT mit zurückgegeben.
  // Mechanik analog zur ungesicherten Routing-Fläche von /prekeys u. GET /mls/keypackages.
  if (req.method === 'POST' && req.url === '/mls/account-devices') {
    try {
      const body = await readBody(req);
      const { aregoland_ids } = JSON.parse(body);
      if (!Array.isArray(aregoland_ids)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_ids erforderlich' }));
        return;
      }
      const accounts = {};
      const seenInput = new Set();
      for (const raw of aregoland_ids.slice(0, 500)) {
        const id = sanitizeId(raw);
        if (!id || seenInput.has(id)) continue;
        seenInput.add(id);
        const eudiHash = findEudiHashForAregolandId(id);
        if (!eudiHash) {
          // Nicht verknüpft (Single-Device / vor erstem /identity/link) oder
          // abgespaltenes Konto: das Gerät steht für sich selbst.
          accounts[id] = [id];
          continue;
        }
        const devices = listLinkedIdentities(eudiHash)
          .filter(l => !l.is_separated)
          .map(l => l.aregoland_id);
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
  // Body: { eudi_hash, aregoland_id, device_name?, attestation?, key_material? }. Erstes Gerät wird primär.
  // attestation (Sub e Phase 1) ist ein optionaler String — Aregoland persistiert ihn wenn vorhanden.
  // Sub e Phase 2 (1074a): key_material zeigt das Schlüssel-Backend an, attestation_verified
  // wird format-only gegen das jeweilige Schema geprüft (Voll-Chain-Verifikation = Sub-c).
  if (req.method === 'POST' && req.url === '/identity/link') {
    try {
      const body = await readBody(req);
      const { eudi_hash, aregoland_id, device_name, attestation, key_material, hardware_security_level, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!eudi_hash || !aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash und aregoland_id erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      const id = sanitizeId(aregoland_id);
      if (!id) {
        res.writeHead(400); res.end(JSON.stringify({ error: 'invalid_aregoland_id' })); return;
      }
      const attestationValue = typeof attestation === 'string' && attestation.length > 0
        ? attestation.slice(0, 4096)
        : null;
      const keyMaterialValue = ['software', 'hardware-webauthn', 'hardware-android'].includes(key_material)
        ? key_material : null;
      const securityLevelValue = normalizeHardwareSecurityLevel(hardware_security_level);
      // Format-only-Validierung (Sub e Phase 2 / 1074a). Voll-Chain-Verifikation ist Sub-c.
      const attestationVerified = attestationValue && keyMaterialValue
        ? validateAttestationFormat(keyMaterialValue, attestationValue) ? 1 : 0
        : 0;
      // Prüfen ob diese Aregoland-ID schon unter einem anderen EUDI verknüpft ist
      const conflict = db.exec(
        `SELECT eudi_hash FROM eudi_identity_link WHERE aregoland_id = ? AND eudi_hash != ?`,
        [id, normalized]
      );
      if (conflict.length && conflict[0].values.length) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_already_linked_to_other_eudi' }));
        return;
      }

      // Bereits unter dieses EUDI verknüpft? — dann nur device_name + last_seen + attestation aktualisieren
      const existing = db.exec(
        `SELECT is_primary FROM eudi_identity_link WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, id]
      );
      const now = new Date().toISOString();

      if (existing.length && existing[0].values.length) {
        if (attestationValue !== null) {
          db.run(
            `UPDATE eudi_identity_link SET device_name = COALESCE(?, device_name),
                                          attestation = ?, last_seen_at = ?,
                                          key_material = COALESCE(?, key_material),
                                          attestation_verified = ?,
                                          hardware_security_level = COALESCE(?, hardware_security_level)
             WHERE eudi_hash = ? AND aregoland_id = ?`,
            [typeof device_name === 'string' ? device_name.slice(0, 80) : null, attestationValue, now, keyMaterialValue, attestationVerified, securityLevelValue, normalized, id]
          );
        } else if (typeof device_name === 'string' || keyMaterialValue || securityLevelValue) {
          db.run(
            `UPDATE eudi_identity_link SET device_name = COALESCE(?, device_name),
                                          last_seen_at = ?,
                                          key_material = COALESCE(?, key_material),
                                          hardware_security_level = COALESCE(?, hardware_security_level)
             WHERE eudi_hash = ? AND aregoland_id = ?`,
            [typeof device_name === 'string' ? device_name.slice(0, 80) : null, now, keyMaterialValue, securityLevelValue, normalized, id]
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
        const linkDirRows = db.exec(`SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [id]);
        const linkDirKey = (linkDirRows.length && linkDirRows[0].values.length) ? linkDirRows[0].values[0][0] : null;
        let linkValid = false;
        if (linkDirKey) {
          linkValid = await verifyEcdsaSignature(id, signature, linkDataToVerify);
        } else {
          if (!public_key_jwk) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'public_key_jwk erforderlich', message: 'Kein Verzeichnis-Eintrag — Public-Key muss mitgeliefert werden' }));
            return;
          }
          let linkDerivedId = null;
          try { linkDerivedId = await deriveAregolandIdFromJwk(public_key_jwk); } catch { linkDerivedId = null; }
          if (!aregolandIdSelfCertifies(linkDerivedId, id)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'key_id_mismatch', message: 'Public-Key gehört nicht zu dieser Aregoland-ID' }));
            return;
          }
          linkValid = await verifyEcdsaSignatureWithJwk(public_key_jwk, signature, linkDataToVerify);
        }
        if (!linkValid) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_signature', message: 'Geräte-Verknüpfung nicht vom Geräte-Inhaber autorisiert' }));
          return;
        }
        // Erstes nicht-abgespaltenes Gerät? → primär
        const existingPrimary = db.exec(
          `SELECT 1 FROM eudi_identity_link
           WHERE eudi_hash = ? AND is_primary = 1 AND is_separated = 0 LIMIT 1`,
          [normalized]
        );
        const isPrimary = !(existingPrimary.length && existingPrimary[0].values.length) ? 1 : 0;
        // Aufgabe 1138: neuer EUDI-Hash (kein bisheriges Primary) → Lifetime-Counter +1.
        if (isPrimary === 1) bumpLifetimeCounter('eudi_hashes_total_linked', 1);
        const name = typeof device_name === 'string' ? device_name.slice(0, 80) : null;
        db.run(
          `INSERT INTO eudi_identity_link
             (eudi_hash, aregoland_id, is_primary, is_separated, device_name, created_at, last_seen_at, attestation, key_material, attestation_verified, hardware_security_level)
           VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
          [normalized, id, isPrimary, name, now, now, attestationValue, keyMaterialValue, attestationVerified, securityLevelValue]
        );
        // Spiegeln in user_auth.eudi_hash für Legacy-Pfade (Backup-Recovery etc.)
        const userExists = db.exec(`SELECT 1 FROM user_auth WHERE aregoland_id = ?`, [id]);
        if (userExists.length && userExists[0].values.length) {
          db.run(`UPDATE user_auth SET eudi_hash = ? WHERE aregoland_id = ?`, [normalized, id]);
        } else {
          db.run(
            `INSERT INTO user_auth (aregoland_id, eudi_hash, letzter_heartbeat) VALUES (?, ?, ?)`,
            [id, normalized, now]
          );
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/unlink — Gerät vom EUDI-Hash entfernen ─────────────────
  // Body: { eudi_hash, aregoland_id (Caller, EUDI-Bestätigung), target_aregoland_id }
  if (req.method === 'POST' && req.url === '/identity/unlink') {
    try {
      const body = await readBody(req);
      const { eudi_hash, aregoland_id, target_aregoland_id } = JSON.parse(body);
      if (!eudi_hash || !aregoland_id || !target_aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, aregoland_id und target_aregoland_id erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, aregoland_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      // War das Ziel primär? → ggf. anderen non-separated als primär promoten
      const targetRow = db.exec(
        `SELECT is_primary, is_separated FROM eudi_identity_link
         WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, target_aregoland_id]
      );
      if (!targetRow.length || !targetRow[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_not_linked' }));
        return;
      }
      const [wasPrimary, wasSeparated] = targetRow[0].values[0];
      db.run(
        `DELETE FROM eudi_identity_link WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, target_aregoland_id]
      );
      // Aufgabe 1175b: war das entfernte Gerät das Hauptgerät, Marker mitnehmen.
      // Die Lücke füllen die verbleibenden Geräte beim nächsten Bestand-Init oder
      // manuellen Wechsel — kein Auto-Promote nötig (ein „leeres" Hauptgerät ist
      // ein gültiger Zustand, Sub c hält dann mit dem Sender-Key-Erzeugen ein).
      try {
        db.run(`DELETE FROM aregoland_main_device WHERE aregoland_id = ?`, [target_aregoland_id]);
      } catch {}
      // Aufgabe 1226a: Replica-Einträge des entfernten Geräts mit weg — die Datei
      // wandert auf dem Gerät weg, der Bookkeeping-Eintrag wäre tot.
      try {
        db.run(`DELETE FROM user_cloud_file_replicas WHERE aregoland_id = ?`, [target_aregoland_id]);
      } catch {}
      if (wasPrimary && !wasSeparated) {
        const candidates = db.exec(
          `SELECT aregoland_id FROM eudi_identity_link
           WHERE eudi_hash = ? AND is_separated = 0
           ORDER BY last_seen_at DESC, created_at ASC LIMIT 1`,
          [normalized]
        );
        if (candidates.length && candidates[0].values.length) {
          db.run(
            `UPDATE eudi_identity_link SET is_primary = 1
             WHERE eudi_hash = ? AND aregoland_id = ?`,
            [normalized, candidates[0].values[0][0]]
          );
        }
      }
      // Legacy-Spalte aufräumen wenn die letzte Verknüpfung entfernt wurde
      const remaining = db.exec(
        `SELECT 1 FROM eudi_identity_link WHERE aregoland_id = ? LIMIT 1`,
        [target_aregoland_id]
      );
      if (!remaining.length || !remaining[0].values.length) {
        db.run(`UPDATE user_auth SET eudi_hash = NULL WHERE aregoland_id = ?`, [target_aregoland_id]);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/set-primary — primäre verknüpfte ID umstellen ──────────
  // Body: { eudi_hash, aregoland_id (Caller), target_aregoland_id }
  if (req.method === 'POST' && req.url === '/identity/set-primary') {
    try {
      const body = await readBody(req);
      const { eudi_hash, aregoland_id, target_aregoland_id } = JSON.parse(body);
      if (!eudi_hash || !aregoland_id || !target_aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, aregoland_id und target_aregoland_id erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, aregoland_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      const targetRow = db.exec(
        `SELECT is_separated FROM eudi_identity_link WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, target_aregoland_id]
      );
      if (!targetRow.length || !targetRow[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_not_linked' }));
        return;
      }
      if (targetRow[0].values[0][0]) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cannot_set_separated_as_primary' }));
        return;
      }
      // Alle non-separated auf 0, Ziel auf 1
      db.run(
        `UPDATE eudi_identity_link SET is_primary = 0
         WHERE eudi_hash = ? AND is_separated = 0`,
        [normalized]
      );
      db.run(
        `UPDATE eudi_identity_link SET is_primary = 1, last_seen_at = ?
         WHERE eudi_hash = ? AND aregoland_id = ?`,
        [new Date().toISOString(), normalized, target_aregoland_id]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/main-device — Hauptgerät unter EUDI markieren (Aufgabe 1175b) ──
  // Body: { eudi_hash, aregoland_id (Caller), target_aregoland_id, device_pubkey? }.
  // Wird Träger der Sender-Keys-Erzeugung in 1175c. Server speichert die Markierung
  // und broadcastet `main_device_changed` an alle online verknüpften Geräte unter
  // demselben EUDI-Hash. Auth analog zu /identity/set-primary: EUDI-Mitgliedschaft
  // des Callers reicht (keine ECDSA-Signatur — die Aktion ist nicht destruktiv).
  if (req.method === 'POST' && req.url === '/identity/main-device') {
    try {
      const body = await readBody(req);
      const { eudi_hash, aregoland_id, target_aregoland_id, device_pubkey } = JSON.parse(body);
      if (!eudi_hash || !aregoland_id || !target_aregoland_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, aregoland_id und target_aregoland_id erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, aregoland_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      const targetRow = db.exec(
        `SELECT is_separated FROM eudi_identity_link WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, target_aregoland_id]
      );
      if (!targetRow.length || !targetRow[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_not_linked' }));
        return;
      }
      if (targetRow[0].values[0][0]) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cannot_set_separated_as_main_device' }));
        return;
      }
      const pubkey = typeof device_pubkey === 'string' ? device_pubkey.slice(0, 4096) : '';
      setMainDeviceForEudi(normalized, target_aregoland_id, pubkey);
      pushMainDeviceChanged(normalized, target_aregoland_id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/cloud-device-mode — Wolke-Modus pro Gerät (Aufgabe 1226a) ──
  // Body: { eudi_hash, aregoland_id (Caller), target_aregoland_id, mode: 'storage'|'mirror' }
  // Auth wie /identity/main-device: EUDI-Mitgliedschaft des Callers reicht (nicht
  // destruktiv; jedes verknüpfte Gerät darf den Modus für jedes andere setzen,
  // weil unter einem EUDI-Hash sowieso alle dieselbe Trust-Domain sind).
  if (req.method === 'POST' && req.url === '/identity/cloud-device-mode') {
    try {
      const body = await readBody(req);
      const { eudi_hash, aregoland_id, target_aregoland_id, mode } = JSON.parse(body);
      if (!eudi_hash || !aregoland_id || !target_aregoland_id || !mode) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, aregoland_id, target_aregoland_id und mode erforderlich' }));
        return;
      }
      if (mode !== 'storage' && mode !== 'mirror') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'mode_must_be_storage_or_mirror' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, aregoland_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      const targetRow = db.exec(
        `SELECT is_separated FROM eudi_identity_link WHERE eudi_hash = ? AND aregoland_id = ?`,
        [normalized, target_aregoland_id]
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
         WHERE eudi_hash = ? AND aregoland_id = ?`,
        [mode, normalized, target_aregoland_id]
      );
      // Live-Broadcast an alle online verknüpften Geräte, damit lokales UI
      // sich sofort spiegelt (analog zu main_device_changed).
      pushCloudDeviceModeChanged(normalized, target_aregoland_id, mode);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, linked_identities: listLinkedIdentities(normalized) }));
    } catch {
      res.writeHead(400); res.end();
    }
    return;
  }

  // ── POST /identity/separate — abgespaltene ID markieren oder anlegen ─────
  // Body Variante 1 (mark):   { eudi_hash, aregoland_id (Caller), target_aregoland_id, action: 'mark' }
  // Body Variante 2 (create): { eudi_hash, aregoland_id (Caller), action: 'create',
  //                             new_aregoland_id, device_name? }
  if (req.method === 'POST' && req.url === '/identity/separate') {
    try {
      const body = await readBody(req);
      const { eudi_hash, aregoland_id, action, target_aregoland_id, new_aregoland_id, device_name } =
        JSON.parse(body);
      if (!eudi_hash || !aregoland_id || !action) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'eudi_hash, aregoland_id und action erforderlich' }));
        return;
      }
      const normalized = eudi_hash.trim();
      if (!isLinkedUnderEudi(normalized, aregoland_id)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'caller_not_linked_under_eudi' }));
        return;
      }
      const now = new Date().toISOString();

      if (action === 'mark') {
        if (!target_aregoland_id) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'target_aregoland_id erforderlich' })); return;
        }
        const row = db.exec(
          `SELECT is_primary, is_separated FROM eudi_identity_link
           WHERE eudi_hash = ? AND aregoland_id = ?`,
          [normalized, target_aregoland_id]
        );
        if (!row.length || !row[0].values.length) {
          res.writeHead(404); res.end(JSON.stringify({ error: 'target_not_linked' })); return;
        }
        const [wasPrimary] = row[0].values[0];
        db.run(
          `UPDATE eudi_identity_link SET is_separated = 1, is_primary = 0, last_seen_at = ?
           WHERE eudi_hash = ? AND aregoland_id = ?`,
          [now, normalized, target_aregoland_id]
        );
        if (wasPrimary) {
          const candidates = db.exec(
            `SELECT aregoland_id FROM eudi_identity_link
             WHERE eudi_hash = ? AND is_separated = 0
             ORDER BY last_seen_at DESC, created_at ASC LIMIT 1`,
            [normalized]
          );
          if (candidates.length && candidates[0].values.length) {
            db.run(
              `UPDATE eudi_identity_link SET is_primary = 1
               WHERE eudi_hash = ? AND aregoland_id = ?`,
              [normalized, candidates[0].values[0][0]]
            );
          }
        }
      } else if (action === 'create') {
        if (!new_aregoland_id) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'new_aregoland_id erforderlich' })); return;
        }
        const newId = sanitizeId(new_aregoland_id);
        if (!newId) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'invalid_aregoland_id' })); return;
        }
        const exists = db.exec(
          `SELECT 1 FROM eudi_identity_link WHERE aregoland_id = ? LIMIT 1`,
          [newId]
        );
        if (exists.length && exists[0].values.length) {
          res.writeHead(409); res.end(JSON.stringify({ error: 'aregoland_id_already_used' })); return;
        }
        const name = typeof device_name === 'string' ? device_name.slice(0, 80) : null;
        db.run(
          `INSERT INTO eudi_identity_link
             (eudi_hash, aregoland_id, is_primary, is_separated, device_name, created_at, last_seen_at)
           VALUES (?, ?, 0, 1, ?, ?, ?)`,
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

  // ── POST /account/delete — Konto endgültig löschen (Aufgabe 1137a) ─────────
  // Signiert mit dem privaten Schlüssel der initiierenden Aregoland-ID.
  // Räumt alle Aregoland-IDs unter dem gemeinsamen EUDI-Hash; ohne EUDI nur die
  // initiierende ID. Identischer Code-Pfad wie Auto-Cleanup (1137c).
  if (req.method === 'POST' && req.url === '/account/delete') {
    try {
      const body = await readBody(req);
      const { aregoland_id, signature, timestamp } = JSON.parse(body);
      if (!aregoland_id || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id, signature, timestamp erforderlich' }));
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
        aregoland_id, signature, aregoland_id + 'delete-account' + timestamp
      );
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const result = await deleteAccountForUser(aregoland_id, { reason: 'manual' });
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
      const aregolandId = req.headers['x-aregoland-id'];
      if (!aregolandId || typeof aregolandId !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'x-aregoland-id Header erforderlich' }));
        return;
      }
      const authRows = db.exec(
        `SELECT 1 FROM user_auth WHERE aregoland_id = ?`,
        [aregolandId]
      );
      if (!authRows.length || !authRows[0].values.length) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'aregoland_id_not_found' }));
        return;
      }

      const body = await readBody(req);
      const parsed = JSON.parse(body || '{}');
      const safe = /^[A-Za-z0-9_-]+$/;

      if (action === 'upload-url') {
        const { spaceId, attachmentId, mimeType, roomId } = parsed;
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
          [s3Key, aregolandId, new Date().toISOString()]
        );
        // 1217e: Pro-Haus-Storage-Provider auflösen (Raum-Override optional).
        const safeRoomId = roomId && safe.test(roomId) ? roomId : '';
        const adapter = resolveSpaceAdapter(db, spaceId, safeRoomId);
        let url;
        // 208b: Nicht-S3-Häuser (WebDAV/SFTP/OneDrive/Google-Drive) können keine
        // presigned URL liefern — ihr getUploadUrl wirft bewusst. Signal ist
        // `downloadFile` (nur die Proxy-Adapter bieten den Pipe-Helper). Wie
        // bei der Wolke (1224d) reicht der Server das Blob durch: Client PUT'tet
        // zur Proxy-URL, der Server schreibt es mit uploadFile in den Haus-
        // Speicher. S3 (Default/Hetzner) bleibt beim presigned-Direkt-Upload.
        if (typeof adapter.downloadFile === 'function') {
          const token = mintProxyToken({
            scope: 'space-attachment-upload',
            space_id: spaceId,
            room_id: safeRoomId,
            s3_key: s3Key,
            exp: Date.now() + 15 * 60 * 1000, // 15 min — große Uploads
          });
          url = `/room-task-attachments/proxy/upload?token=${encodeURIComponent(token)}`;
        } else {
          // Client lädt encrypted-ciphertext hoch → Content-Type ist immer octet-stream.
          url = await adapter.getUploadUrl(s3Key, 'application/octet-stream');
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url, s3Key, provider: adapter.provider }));
        return;
      }

      if (action === 'download-url') {
        const { s3Key } = parsed;
        if (!s3Key || typeof s3Key !== 'string' || !s3Key.startsWith('room-task-attachments/')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'gültiger s3Key (room-task-attachments/...) erforderlich' }));
          return;
        }
        // spaceId aus dem Key ableiten — Format: room-task-attachments/<spaceId>/<attachmentId>
        const keyParts = s3Key.split('/');
        const spaceIdFromKey = keyParts[1] || '';
        const adapter = resolveSpaceAdapter(db, spaceIdFromKey);
        let url;
        // 208b: Nicht-S3-Häuser haben kein presigning — Server-Proxy wie beim
        // Upload. Client GET'tet die Proxy-URL, der Server zieht das Blob mit
        // downloadFile aus dem Haus-Speicher und pipet es durch.
        if (typeof adapter.downloadFile === 'function') {
          const token = mintProxyToken({
            scope: 'space-attachment-download',
            space_id: spaceIdFromKey,
            s3_key: s3Key,
            exp: Date.now() + 15 * 60 * 1000,
          });
          url = `/room-task-attachments/proxy/download?token=${encodeURIComponent(token)}`;
        } else {
          url = await adapter.getFileUrl(s3Key);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, url, provider: adapter.provider }));
        return;
      }

      if (action === 'delete') {
        const { s3Key } = parsed;
        if (!s3Key || typeof s3Key !== 'string' || !s3Key.startsWith('room-task-attachments/')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'gültiger s3Key (room-task-attachments/...) erforderlich' }));
          return;
        }
        const keyParts = s3Key.split('/');
        const spaceIdFromKey = keyParts[1] || '';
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
        if (ownerId !== null && ownerId !== aregolandId) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'not_attachment_uploader' }));
          return;
        }
        const adapter = resolveSpaceAdapter(db, spaceIdFromKey);
        await adapter.deleteFile(s3Key);
        db.run(`DELETE FROM room_task_attachment_owners WHERE s3_key = ?`, [s3Key]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, provider: adapter.provider }));
        return;
      }
    } catch (err) {
      console.error('[RoomTaskAttachments] Fehler:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'attachment_op_failed' }));
    }
    return;
  }

  // ── Room-Task-Attachments Server-Proxy (208b) — Nicht-S3-Häuser ─────────────
  //
  // Spiegelt den Wolke-Proxy (1224d). Häuser mit WebDAV/SFTP/OneDrive/Google-
  // Drive haben kein presigning: Credentials müssen serverseitig bleiben.
  // upload-url/download-url minten für diese Adapter eine Proxy-URL mit HMAC-
  // signiertem, kurzlebigem Token. Hier reicht der Server das verschlüsselte
  // Blob durch — Klartext sieht er nie (Client hat E2E-verschlüsselt).
  if (req.method === 'PUT' && req.url.startsWith('/room-task-attachments/proxy/upload')) {
    try {
      const u = new URL(req.url, 'http://x');
      const payload = verifyProxyToken(u.searchParams.get('token') || '');
      if (!payload || payload.scope !== 'space-attachment-upload') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      if (Date.now() > Number(payload.exp || 0)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_expired' }));
        return;
      }
      // Adapter neu auflösen — Provider/Key sind in den Token gegossen, die
      // Config darf inzwischen geändert worden sein.
      const adapter = resolveSpaceAdapter(db, String(payload.space_id || ''), String(payload.room_id || ''));
      if (typeof adapter.uploadFile !== 'function') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_no_upload_pipe' }));
        return;
      }
      const buf = await readBodyBuffer(req);
      const contentType = req.headers['content-type'] || 'application/octet-stream';
      await adapter.uploadFile(String(payload.s3_key), buf, contentType);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[RoomTaskAttachments] PUT proxy/upload:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'upload_failed', detail: String(err?.message || err) }));
    }
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/room-task-attachments/proxy/download')) {
    try {
      const u = new URL(req.url, 'http://x');
      const payload = verifyProxyToken(u.searchParams.get('token') || '');
      if (!payload || payload.scope !== 'space-attachment-download') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      if (Date.now() > Number(payload.exp || 0)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'token_expired' }));
        return;
      }
      const adapter = resolveSpaceAdapter(db, String(payload.space_id || ''));
      if (typeof adapter.downloadFile !== 'function') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'adapter_no_download_pipe' }));
        return;
      }
      const buf = await adapter.downloadFile(String(payload.s3_key));
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
      });
      res.end(buf);
    } catch (err) {
      console.error('[RoomTaskAttachments] GET proxy/download:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'download_failed', detail: String(err?.message || err) }));
    }
    return;
  }

  // ── POST /fsk/generate — Freischaltcode generieren (intern/CC) ──────────────
  if (req.method === 'POST' && req.url === '/fsk/generate') {
    try {
      const body = await readBody(req);
      const { space_id, fsk_stufe } = JSON.parse(body);
      if (!space_id || ![6, 12, 16].includes(fsk_stufe)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'space_id und fsk_stufe (6/12/16) erforderlich' }));
        return;
      }
      const code = `FSK${fsk_stufe}-${Array.from({ length: 4 }, () => CHARSET[Math.floor(Math.random() * CHARSET.length)]).join('')}-${Array.from({ length: 4 }, () => CHARSET[Math.floor(Math.random() * CHARSET.length)]).join('')}`;
      const now = new Date().toISOString();
      const gueltigBis = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      db.run(`INSERT OR REPLACE INTO fsk_approved_spaces (space_id, fsk_stufe, freischaltcode, code_erstellt_am, code_gueltig_bis, code_eingeloest, letzter_heartbeat) VALUES (?, ?, ?, ?, ?, 0, ?)`,
        [space_id, fsk_stufe, code, now, gueltigBis, now]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, code, gueltig_bis: gueltigBis }));
    } catch {
      res.writeHead(400, cors); res.end();
    }
    return;
  }

  // ── POST /fsk/redeem — Freischaltcode einlösen ─────────────────────────────
  //
  // Aufgabe 199d (Audit 6.22): Das Einlösen bindet die FSK-Freischaltung an den
  // Gründer. Der Absender muss beweisen, dass er die `gruender_id` ist (ECDSA-
  // Signatur über `fsk-redeem|<space_id>|<gruender_id>|<ts>`, ±5 min gegen
  // Replay, geprüft via verifyIdentityOwnership — Verzeichnis-Schlüssel ODER
  // selbst-zertifizierender Public-Key, deckt Kind-Gründer ohne Verzeichnis-
  // Eintrag ab). Die gespeicherte `gruender_id` ist danach die Wahrheit, gegen
  // die der Heartbeat prüft, damit kein Fremder die Freischaltung am Leben hält.
  if (req.method === 'POST' && req.url === '/fsk/redeem') {
    try {
      const body = await readBody(req);
      const { space_id, code, gruender_id, signature, timestamp, gruender_public_key_jwk } = JSON.parse(body);
      if (!space_id || !code || !gruender_id) {
        res.writeHead(400, cors);
        res.end(JSON.stringify({ error: 'space_id, code und gruender_id erforderlich' }));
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
      const redeemCanonical = `fsk-redeem|${space_id}|${gruender_id}|${timestamp}`;
      const redeemJwk = gruender_public_key_jwk && typeof gruender_public_key_jwk === 'object' ? gruender_public_key_jwk : null;
      if (!(await verifyIdentityOwnership(gruender_id, signature, redeemCanonical, redeemJwk))) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const rows = db.exec(`SELECT fsk_stufe, code_gueltig_bis, code_eingeloest FROM fsk_approved_spaces WHERE space_id = ? AND freischaltcode = ?`, [space_id, code]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_code' }));
        return;
      }
      const [fsk_stufe, gueltig_bis, eingeloest] = rows[0].values[0];
      if (eingeloest) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'already_redeemed' }));
        return;
      }
      if (new Date(gueltig_bis) < new Date()) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'expired' }));
        return;
      }
      const now = new Date().toISOString();
      db.run(`UPDATE fsk_approved_spaces SET code_eingeloest = 1, letzter_heartbeat = ?, gruender_id = ? WHERE space_id = ? AND freischaltcode = ?`, [now, gruender_id, space_id, code]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, fsk_stufe }));
    } catch {
      res.writeHead(400, cors); res.end();
    }
    return;
  }

  // ── POST /fsk/heartbeat — FSK-Heartbeat (alle 30 Tage) ────────────────────
  //
  // Aufgabe 199d (Audit 6.22): Eigentümer-Nachweis. Vorher nahm der Endpoint
  // jede bekannte space_id ungeprüft an — wer eine space_id kannte, konnte eine
  // FSK-Freischaltung beliebig am Leben halten und so den Auto-Cleanup nach 30
  // Tagen Inaktivität aushebeln (bei einem Kinderschutz-System sicherheits-
  // relevant). Jetzt MUSS der Absender beweisen, dass er der eingetragene
  // Gründer ist: ECDSA-Signatur über `fsk-heartbeat|<space_id>|<gruender_id>|<ts>`
  // (±5 min gegen Replay, verifyIdentityOwnership), und die gruender_id muss mit
  // der beim Einlösen gespeicherten übereinstimmen. Alt-Zeilen (vor 199d
  // eingelöst, gruender_id NULL) werden vom ersten gültig signierten Heartbeat
  // gebunden (Trust-on-first-use) — danach gilt der reguläre Abgleich.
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
      const rows = db.exec(`SELECT code_eingeloest, gruender_id FROM fsk_approved_spaces WHERE space_id = ?`, [space_id]);
      if (!rows.length || !rows[0].values.length || !rows[0].values[0][0]) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_approved' }));
        return;
      }
      // Nur der eingetragene Gründer darf heartbeaten. Alt-Zeilen ohne gruender_id
      // (vor 199d eingelöst) werden hier einmalig gebunden.
      const storedGruenderId = rows[0].values[0][1];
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
  const fskStatusMatch = req.method === 'GET' && req.url?.match(/^\/fsk\/status\/(.+)$/);
  if (fskStatusMatch) {
    const spaceId = decodeURIComponent(fskStatusMatch[1]);
    const rows = db.exec(`SELECT fsk_stufe, letzter_heartbeat, code_eingeloest FROM fsk_approved_spaces WHERE space_id = ?`, [spaceId]);
    if (!rows.length || !rows[0].values.length || !rows[0].values[0][2]) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ approved: false, fsk_stufe: 18 }));
      return;
    }
    const [fsk_stufe, letzter_heartbeat] = rows[0].values[0];
    const heartbeatAge = Date.now() - new Date(letzter_heartbeat).getTime();
    const expired = heartbeatAge > 30 * 24 * 60 * 60 * 1000;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ approved: !expired, fsk_stufe: expired ? 18 : fsk_stufe, letzter_heartbeat }));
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

  // ── POST /push/register — Push-Token registrieren (ECDSA-signiert) (ARE-345) ──
  if (req.method === 'POST' && req.url === '/push/register') {
    try {
      const body = await readBody(req);
      const { aregoland_id, token, provider, signature, timestamp } = JSON.parse(body);
      if (!aregoland_id || !token || !provider || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      if (provider !== 'fcm') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_provider' }));
        return;
      }
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      const dataToVerify = aregoland_id + token + timestamp;
      const valid = await verifyEcdsaSignature(aregoland_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      const now = Date.now();
      db.run(
        `INSERT OR REPLACE INTO push_tokens (aregoland_id, token, provider, updated_at) VALUES (?, ?, ?, ?)`,
        [aregoland_id, token, provider, now]
      );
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
      const { aregoland_id, token, signature, timestamp } = JSON.parse(body);
      if (!aregoland_id || !token || !signature || !timestamp) {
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
      const dataToVerify = aregoland_id + 'deregister' + timestamp;
      const valid = await verifyEcdsaSignature(aregoland_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      db.run(`DELETE FROM push_tokens WHERE aregoland_id = ? AND token = ?`, [aregoland_id, token]);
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
      const { aregoland_id, target_aregoland_id, signature, timestamp } = JSON.parse(body);
      if (!aregoland_id || !target_aregoland_id || !signature || !timestamp) {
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
      // Rate Limiting: max 5 Wakeups/min
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!pushWakeupRateLimit.has(aregoland_id)) pushWakeupRateLimit.set(aregoland_id, []);
      const timestamps = pushWakeupRateLimit.get(aregoland_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      const dataToVerify = aregoland_id + target_aregoland_id + timestamp;
      const valid = await verifyEcdsaSignature(aregoland_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Push-Tokens des Ziels laden
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE aregoland_id = ?`,
        [target_aregoland_id]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, pushed: 0, reason: 'no_tokens' }));
        timestamps.push(now);
        pushWakeupRateLimit.set(aregoland_id, timestamps);
        return;
      }
      // Leere Wakeup-Pushes versenden (kein Nachrichteninhalt — P2P-Prinzip)
      let pushed = 0;
      for (const [token, provider] of rows[0].values) {
        try {
          if (provider === 'fcm') {
            await sendFcmWakeup(token);
            pushed++;
          }
        } catch {
          // Token möglicherweise ungültig — nicht löschen, Cleanup erledigt das
        }
      }
      timestamps.push(now);
      pushWakeupRateLimit.set(aregoland_id, timestamps);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /push/call — High-Priority-Anruf-Push an Arego-ID (84a) ────────────
  // Weckt das geschlossene/gesperrte Gerät des Angerufenen für einen eingehenden
  // Anruf. Inhaltsfrei (Variante A): nur { _t:'call', room } — KEIN Name/Foto.
  // KINDERSCHUTZ greift VOR dem Push: ein Fremder weckt ein Kind nie — nur ein
  // vom Verwalter freigegebener Kontakt (Erlaubnis-Schein) oder der Verwalter selbst.
  if (req.method === 'POST' && req.url === '/push/call') {
    try {
      const body = await readBody(req);
      const { aregoland_id, target_aregoland_id, room, permit, signature, timestamp } = JSON.parse(body);
      if (!aregoland_id || !target_aregoland_id || !room || !signature || !timestamp) {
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
      if (!pushCallRateLimit.has(aregoland_id)) pushCallRateLimit.set(aregoland_id, []);
      const timestamps = pushCallRateLimit.get(aregoland_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 5) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // Anrufer-Signatur prüfen
      const dataToVerify = aregoland_id + target_aregoland_id + room + timestamp;
      const valid = await verifyEcdsaSignature(aregoland_id, signature, dataToVerify);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // ── KINDERSCHUTZ — vor dem Push prüfen ──────────────────────────────────
      // Ist das Ziel ein Kind (hat einen Verwalter)? Dann darf NUR ein Verwalter
      // oder ein per Erlaubnis-Schein freigegebener Kontakt anklingeln.
      const authRows = db.exec(
        `SELECT guardian_1, guardian_2, calls_enabled FROM user_auth WHERE aregoland_id = ?`,
        [target_aregoland_id]
      );
      const arow = authRows.length && authRows[0].values.length ? authRows[0].values[0] : null;
      const v1 = arow ? arow[0] : null;
      const v2 = arow ? arow[1] : null;
      const callsEnabled = arow ? arow[2] : 1;
      const isChildTarget = !!(v1 || v2);
      if (isChildTarget) {
        if (callsEnabled === 0) {
          // Anrufe für dieses Kind vom Verwalter ganz abgeschaltet → kein Push.
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'calls_disabled' }));
          return;
        }
        const callerIsGuardian = isGuardianMatch(aregoland_id, v1, v2);
        if (!callerIsGuardian) {
          const permitOk = await verifyCallPermit(permit, aregoland_id, target_aregoland_id, v1, v2);
          if (!permitOk) {
            // Fremder/Nicht-freigegebener → NIE anklingeln. Kein Push.
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'not_allowed_for_child' }));
            return;
          }
        }
      }
      // Push-Tokens ALLER Geräte des Angerufenen laden (Multi-Device via EUDI-Link).
      const targetIds = [...getLinkedAregolandIds(target_aregoland_id)];
      const placeholders = targetIds.map(() => '?').join(',');
      const rows = db.exec(
        `SELECT token, provider FROM push_tokens WHERE aregoland_id IN (${placeholders})`,
        targetIds
      );
      timestamps.push(now);
      pushCallRateLimit.set(aregoland_id, timestamps);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, pushed: 0, reason: 'no_tokens' }));
        return;
      }
      let pushed = 0;
      for (const [token, provider] of rows[0].values) {
        try {
          if (provider === 'fcm') {
            await sendFcmCall(token, room);
            pushed++;
          }
        } catch {
          // Token evtl. ungültig — nicht löschen, Cleanup erledigt das
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pushed }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /prekeys — Pre-Key-Bundle hochladen (ECDSA-signiert) (ARE-341) ─────
  if (req.method === 'POST' && req.url === '/prekeys') {
    try {
      const body = await readBody(req);
      const { aregoland_id, identity_key, registration_id, signed_pre_key_id, signed_pre_key,
              signed_pre_key_signature, one_time_pre_keys, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!aregoland_id || !identity_key || signed_pre_key_id == null || !signed_pre_key ||
          !signed_pre_key_signature || !signature || !timestamp) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'missing_fields' }));
        return;
      }
      // Timestamp-Validierung (max 5 Minuten alt)
      const tsAge = Math.abs(Date.now() - new Date(timestamp).getTime());
      if (tsAge > 5 * 60 * 1000) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'timestamp_expired' }));
        return;
      }
      // Rate Limiting: max 10 Uploads/Minute
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!preKeyRateLimit.has(aregoland_id)) preKeyRateLimit.set(aregoland_id, []);
      const timestamps = preKeyRateLimit.get(aregoland_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // ECDSA-Signaturverifikation. Audit 135 (B5): verifyIdentityOwnership statt
      // verifyEcdsaSignature, damit Konten OHNE Verzeichnis-Eintrag (Kinder stehen
      // nie im user_directory, und der Eintrag läuft ohnehin per TTL ab) ihr
      // Pre-Key-Bundle hochladen können. Der selbst-zertifizierende Pfad prüft den
      // mitgelieferten public_key_jwk (Fingerabdruck muss die ID ergeben) gegen den
      // vollen Schlüssel-Anker (Aufgabe 283). Erwachsene mit Verzeichnis-Schlüssel
      // laufen weiter über den Verzeichnis-Pfad — abwärtskompatibel.
      const dataToVerify = aregoland_id + identity_key + timestamp;
      const valid = await verifyIdentityOwnership(aregoland_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // One-Time-Pre-Keys: max 50
      const otpks = Array.isArray(one_time_pre_keys) ? one_time_pre_keys.slice(0, 50) : [];
      // Aufgabe 1213: registration_id optional vom Client — Default 0 für Altclients,
      // libsignal generiert eine echte regId per KeyHelper.generateRegistrationId.
      const regId = Number.isInteger(registration_id) ? registration_id : 0;
      db.run(
        `INSERT OR REPLACE INTO pre_key_bundles (aregoland_id, identity_key, registration_id, signed_pre_key_id, signed_pre_key, signed_pre_key_signature, one_time_pre_keys, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [aregoland_id, identity_key, regId, signed_pre_key_id, signed_pre_key, signed_pre_key_signature, JSON.stringify(otpks), now]
      );
      timestamps.push(now);
      preKeyRateLimit.set(aregoland_id, timestamps);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, one_time_pre_key_count: otpks.length }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── POST /prekeys/replenish — One-Time-Pre-Keys nachliefern (ECDSA-signiert) (ARE-341) ──
  if (req.method === 'POST' && req.url === '/prekeys/replenish') {
    try {
      const body = await readBody(req);
      const { aregoland_id, one_time_pre_keys, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!aregoland_id || !one_time_pre_keys || !signature || !timestamp) {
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
      // Rate Limiting
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!preKeyRateLimit.has(aregoland_id)) preKeyRateLimit.set(aregoland_id, []);
      const timestamps = preKeyRateLimit.get(aregoland_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // Audit 135 (B5): verifyIdentityOwnership statt verifyEcdsaSignature — siehe
      // POST /prekeys. Lässt Kinder (kein Verzeichnis-Schlüssel) selbst-zertifiziert
      // nachfüllen; ohne diesen Pfad liefe ihr OTP-Pool nach Aufbrauch leer.
      const dataToVerify = aregoland_id + 'replenish' + timestamp;
      const valid = await verifyIdentityOwnership(aregoland_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Existierendes Bundle laden
      const rows = db.exec(`SELECT one_time_pre_keys FROM pre_key_bundles WHERE aregoland_id = ?`, [aregoland_id]);
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_bundle' }));
        return;
      }
      const existing = JSON.parse(rows[0].values[0][0] || '[]');
      const newKeys = Array.isArray(one_time_pre_keys) ? one_time_pre_keys : [];
      const merged = [...existing, ...newKeys].slice(0, 50);
      db.run(
        `UPDATE pre_key_bundles SET one_time_pre_keys = ?, updated_at = ? WHERE aregoland_id = ?`,
        [JSON.stringify(merged), now, aregoland_id]
      );
      timestamps.push(now);
      preKeyRateLimit.set(aregoland_id, timestamps);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, one_time_pre_key_count: merged.length }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── GET /prekeys/:aregolandId/status — Restmenge ohne OTP-Konsum (Aufgabe 1213) ──
  // Wird vom Client zum Replenish-Check genutzt: "wie viele OTPs liegen noch für mich?".
  // Muss VOR /prekeys/:id stehen, sonst matched die generische Route zuerst und konsumiert.
  const preKeyStatusMatch = req.method === 'GET' && req.url?.match(/^\/prekeys\/([A-Za-z0-9_-]+)\/status$/);
  if (preKeyStatusMatch) {
    try {
      const aregolandId = preKeyStatusMatch[1];
      const rows = db.exec(
        `SELECT one_time_pre_keys FROM pre_key_bundles WHERE aregoland_id = ?`,
        [aregolandId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_bundle' }));
        return;
      }
      const otpks = JSON.parse(rows[0].values[0][0] || '[]');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ remaining_one_time_pre_keys: otpks.length }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── GET /prekeys/:aregolandId — Pre-Key-Bundle abrufen (konsumiert einen One-Time-Pre-Key) (ARE-341) ──
  //
  // Bewusst OHNE Signatur-Pflicht des Anfragenden (Audit 134/135 B1, Aufgabe 312a):
  // Der Bundle-Abruf läuft AUTOMATISCH beim allerersten Kontakt, ohne Nutzer-Aktion.
  // Passkey/WebAuthn-Konten können technisch nicht still im Hintergrund signieren (jede
  // Signatur braucht einen Finger-Tipp), deshalb fährt der Chat-Pfad ohne Anfrage-Signatur
  // (siehe crypto.ts). Eine Signatur-Pflicht würde genau beim ersten Chat eines Passkey-
  // Kontos brechen — inakzeptabel für unsere Kind-Nutzer. Statt Auth schützen daher zwei
  // Bremsen gegen das im Audit gemeldete OTP-Pool-Leerräumen (→ schwächere Forward Secrecy):
  //   1) Pro-Opfer: über dem Limit werden keine One-Time-Pre-Keys mehr herausgegeben,
  //      nur noch der langlebige signed_pre_key (verbraucht keinen OTP). Der Pool kann so
  //      nicht leergeräumt werden; legitime Erstkontakte funktionieren weiter (Fallback,
  //      kein harter Block).
  //   2) Pro-IP: zu viele Abrufe von einer Quelle in kurzer Zeit → 429.
  const preKeyGetMatch = req.method === 'GET' && req.url?.match(/^\/prekeys\/([A-Za-z0-9_-]+)$/);
  if (preKeyGetMatch) {
    try {
      const aregolandId = preKeyGetMatch[1];
      const now = Date.now();
      const minuteAgo = now - 60_000;
      // Pro-IP-Bremse: harte Grenze pro Quelle/Minute → 429.
      const clientIp =
        (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
        req.socket?.remoteAddress ||
        'unknown';
      const ipHits = (preKeyGetIpLimit.get(clientIp) || []).filter(t => t > minuteAgo);
      if (ipHits.length >= 60) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      ipHits.push(now);
      preKeyGetIpLimit.set(clientIp, ipHits);
      const rows = db.exec(
        `SELECT identity_key, registration_id, signed_pre_key_id, signed_pre_key, signed_pre_key_signature, one_time_pre_keys
         FROM pre_key_bundles WHERE aregoland_id = ?`,
        [aregolandId]
      );
      if (!rows.length || !rows[0].values.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_bundle' }));
        return;
      }
      const [identityKey, registrationId, signedPreKeyId, signedPreKey, signedPreKeySig, otpksJson] = rows[0].values[0];
      const otpks = JSON.parse(otpksJson || '[]');
      // Pro-Opfer-Bremse: über dem Limit/Minute keinen OTP mehr konsumieren — nur signed_pre_key.
      const victimHits = (preKeyGetVictimLimit.get(aregolandId) || []).filter(t => t > minuteAgo);
      const otpAllowed = victimHits.length < 10;
      victimHits.push(now);
      preKeyGetVictimLimit.set(aregolandId, victimHits);
      // Einen One-Time-Pre-Key konsumieren (FIFO) — nur solange die Pro-Opfer-Bremse offen ist.
      let consumedPreKey = null;
      if (otpAllowed && otpks.length > 0) {
        consumedPreKey = otpks.shift();
        db.run(
          `UPDATE pre_key_bundles SET one_time_pre_keys = ? WHERE aregoland_id = ?`,
          [JSON.stringify(otpks), aregolandId]
        );
      }
      const bundle = {
        aregoland_id: aregolandId,
        identity_key: identityKey,
        registration_id: registrationId || 0,
        signed_pre_key: { keyId: signedPreKeyId, publicKey: signedPreKey, signature: signedPreKeySig },
        pre_key: consumedPreKey,
        remaining_one_time_pre_keys: otpks.length,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(bundle));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }

  // ── DELETE /prekeys/:aregolandId — Alle Pre-Keys löschen (ECDSA-signiert) (ARE-341) ──
  const preKeyDeleteMatch = req.method === 'DELETE' && req.url?.match(/^\/prekeys\/([A-Za-z0-9_-]+)$/);
  if (preKeyDeleteMatch) {
    try {
      const aregolandId = preKeyDeleteMatch[1];
      const body = await readBody(req);
      const { signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!signature || !timestamp) {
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
      // Audit 135 (B5): verifyIdentityOwnership statt verifyEcdsaSignature — siehe
      // POST /prekeys. So kann auch ein Kind (kein Verzeichnis-Schlüssel) sein
      // eigenes Bundle beim Konto-Reset löschen.
      const dataToVerify = aregolandId + 'delete' + timestamp;
      const valid = await verifyIdentityOwnership(aregolandId, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      db.run(`DELETE FROM pre_key_bundles WHERE aregoland_id = ?`, [aregolandId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(500); res.end();
    }
    return;
  }
  // ── POST /mls/keypackages — KeyPackage-Batch hochladen (ECDSA-signiert) (1216) ─
  // Eine Zeile pro aregoland_id (= ein Gerät, Aufgabe 340b). KeyPackages werden
  // als JSON-Array gespeichert; beim Fetch konsumiert der Server einen (FIFO).
  // Signaturschema analog /prekeys: aregoland_id + ':mls:' + device_id + ':' +
  // timestamp — device_id ist die registrationId des publizierenden Geräts.
  if (req.method === 'POST' && req.url === '/mls/keypackages') {
    try {
      const body = await readBody(req);
      const { aregoland_id, device_id, identity_key, key_packages, signature, timestamp, public_key_jwk } = JSON.parse(body);
      if (!aregoland_id || typeof device_id !== 'number' || !identity_key || !Array.isArray(key_packages) || !signature || !timestamp) {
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
      const now = Date.now();
      const minuteAgo = now - 60_000;
      if (!mlsKeyPackageRateLimit.has(aregoland_id)) mlsKeyPackageRateLimit.set(aregoland_id, []);
      const timestamps = mlsKeyPackageRateLimit.get(aregoland_id).filter(t => t > minuteAgo);
      if (timestamps.length >= 10) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      // Audit 135 (B5) / Aufgabe 325: verifyIdentityOwnership statt
      // verifyEcdsaSignature — analog zu POST /prekeys. Kinder stehen nie im
      // user_directory; ohne diesen Pfad fiele ihr KeyPackage-Upload auf 403 und
      // sie könnten an keiner MLS-Gruppe teilnehmen. Der selbst-zertifizierende
      // Pfad prüft den mitgelieferten public_key_jwk (Fingerabdruck muss die ID
      // ergeben) gegen den Schlüssel-Anker (Aufgabe 283). Erwachsene mit
      // Verzeichnis-Eintrag laufen weiter über den Verzeichnis-Pfad — abwärtskompatibel.
      const dataToVerify = aregoland_id + ':mls:' + device_id + ':' + timestamp;
      const valid = await verifyIdentityOwnership(aregoland_id, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Bestehende KPs für aregoland_id laden und neue anhängen (max 50 Gesamt).
      const existingRows = db.exec(
        `SELECT key_packages FROM mls_key_packages WHERE aregoland_id = ?`,
        [aregoland_id]
      );
      let existing = [];
      if (existingRows.length && existingRows[0].values.length) {
        try { existing = JSON.parse(existingRows[0].values[0][0] || '[]'); } catch { existing = []; }
      }
      const merged = existing.concat(key_packages.filter(k => typeof k === 'string')).slice(0, 50);
      db.run(
        `INSERT OR REPLACE INTO mls_key_packages (aregoland_id, device_id, identity_key, key_packages, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
        [aregoland_id, device_id, identity_key, JSON.stringify(merged), now]
      );
      timestamps.push(now);
      mlsKeyPackageRateLimit.set(aregoland_id, timestamps);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, remaining: merged.length }));
    } catch (err) {
      console.error('[mls/1216] POST /mls/keypackages fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── GET /mls/keypackages/:aregolandId/status — Restmenge des Kontos (1216) ──
  // Muss VOR /mls/keypackages/:id stehen, sonst matched die generische Route zuerst.
  // Eine aregolandId = ein Gerät (Aufgabe 340b): genau ein Restwert.
  const mlsStatusMatch = req.method === 'GET' && req.url?.match(/^\/mls\/keypackages\/([A-Za-z0-9_-]+)\/status$/);
  if (mlsStatusMatch) {
    try {
      const aregolandId = mlsStatusMatch[1];
      const rows = db.exec(
        `SELECT key_packages FROM mls_key_packages WHERE aregoland_id = ?`,
        [aregolandId]
      );
      let remaining = 0;
      if (rows.length && rows[0].values.length) {
        try {
          const arr = JSON.parse(rows[0].values[0][0] || '[]');
          remaining = Array.isArray(arr) ? arr.length : 0;
        } catch { remaining = 0; }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ remaining }));
    } catch (err) {
      console.error('[mls/1216] GET /mls/keypackages/.../status fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── GET /mls/keypackages/:aregolandId — Ein KeyPackage konsumieren (1216) ──
  // Bootstrap/Add-Pfad: Founder zieht ein KeyPackage je Empfänger-aregolandId
  // (= ein Gerät, Aufgabe 340b). Weitere Geräte einer Person sind eigene
  // aregolandIds und werden vom Caller separat aufgelöst und gefetcht.
  const mlsGetMatch = req.method === 'GET' && req.url?.match(/^\/mls\/keypackages\/([A-Za-z0-9_-]+)$/);
  if (mlsGetMatch) {
    try {
      const aregolandId = mlsGetMatch[1];
      const rows = db.exec(
        `SELECT key_packages FROM mls_key_packages WHERE aregoland_id = ?`,
        [aregolandId]
      );
      let arr = [];
      if (rows.length && rows[0].values.length) {
        try { arr = JSON.parse(rows[0].values[0][0] || '[]'); } catch { arr = []; }
      }
      if (!Array.isArray(arr) || arr.length === 0) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_keypackages' }));
        return;
      }
      const consumed = arr.shift();
      db.run(
        `UPDATE mls_key_packages SET key_packages = ? WHERE aregoland_id = ?`,
        [JSON.stringify(arr), aregolandId]
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ aregoland_id: aregolandId, key_package: consumed }));
    } catch (err) {
      console.error('[mls/1216] GET /mls/keypackages/... fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── DELETE /mls/keypackages/:aregolandId/:deviceId — Eigene KPs löschen (1216) ──
  const mlsDeleteMatch = req.method === 'DELETE' && req.url?.match(/^\/mls\/keypackages\/([A-Za-z0-9_-]+)\/(\d+)$/);
  if (mlsDeleteMatch) {
    try {
      const aregolandId = mlsDeleteMatch[1];
      const deviceId = Number(mlsDeleteMatch[2]);
      const body = await readBody(req);
      const { signature, timestamp, public_key_jwk } = JSON.parse(body || '{}');
      if (!signature || !timestamp) {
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
      // Audit 135 (B5) / Aufgabe 325: verifyIdentityOwnership statt
      // verifyEcdsaSignature — siehe POST /mls/keypackages. So kann auch ein Kind
      // (kein Verzeichnis-Schlüssel) seine eigenen KeyPackages löschen.
      const dataToVerify = aregolandId + ':mls-delete:' + deviceId + ':' + timestamp;
      const valid = await verifyIdentityOwnership(aregolandId, signature, dataToVerify, public_key_jwk);
      if (!valid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_signature' }));
        return;
      }
      // Aufgabe 340b: eine Zeile je aregolandId — device_id bleibt nur Teil des
      // Signaturschemas (registrationId des löschenden Geräts), nicht der WHERE-Klausel.
      db.run(`DELETE FROM mls_key_packages WHERE aregoland_id = ?`, [aregolandId]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[mls/1216] DELETE /mls/keypackages fehlgeschlagen:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
    }
    return;
  }

  // ── POST /mls/welcome-relay — MLS-Welcome an einen Empfänger relayen (1216) ──
  // Analog zu /space-sender-key-share: Server sieht Ciphertext, online per
  // WS, offline gepuffert im inbox-Channel des Empfängers (24h TTL).
  if (req.method === 'POST' && req.url === '/mls/welcome-relay') {
    try {
      const body = await readBody(req);
      const { target_user_id, payload } = JSON.parse(body);
      if (!target_user_id || !payload) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'target_user_id und payload erforderlich' }));
        return;
      }
      const msg = JSON.stringify({ type: 'space_mls_welcome', payload });
      const userSockets = onlineUsers.get(target_user_id);
      let delivered = false;
      if (userSockets) {
        for (const ws of userSockets) {
          if (ws.readyState === 1) { ws.send(msg); delivered = true; }
        }
      }
      if (!delivered) {
        const inboxRoom = `inbox:${target_user_id}`;
        storePending(inboxRoom, msg);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered }));
    } catch (err) {
      console.error('[mls/1216] POST /mls/welcome-relay fehlgeschlagen:', err.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid' }));
    }
    return;
  }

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
// referenziert wird. `deliverToInbox` (≈ Z. 3702) feuert dann ins Leere,
// ohne den 24-h-Puffer (`storePending`) als Fallback zu nutzen — Punkt (3)
// der 1257-Diagnose und eine direkte Ursache für Aras' „Nachricht nie
// angekommen"-Symptom.
//
// Pattern aus der `ws`-Doc: pro Tick `ws.ping()`; vor dem nächsten Tick
// prüfen, ob ein Pong angekommen ist (`isAlive`-Flag). Wenn nicht,
// `terminate()` — das emittiert lokal sofort `close`, und der bestehende
// `ws.on('close', ...)`-Handler weiter unten räumt in genau der vom Task
// geforderten Reihenfolge auf: erst `rooms`-Einträge (sonst feuert
// `deliverToInbox` und andere Multi-Cast-Loops weiter in tote Sockets),
// dann `onlineUsers` (deliverToInbox-Eintritts-Punkt), dann `wsSessions`.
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

// ── Aufgabe 1254a: P2P-Signal-Bridge für Direkt-Download-Links (Card 10.x) ──
// Eine kleine, vom Hauptraum-Modell unabhängige Bridge: Sender-Aregoland-Gerät
// und Empfänger-Browser verbinden sich an `/p2p-signal/<token>`, alle
// Nachrichten (Offer/Answer/ICE) werden an alle *anderen* Peers im selben
// Token-Raum weitergeleitet. Der Server inspiziert oder speichert nichts —
// einzige Begrenzung: Frame-Größe (64 KiB) gegen Daten-Tunnelung. Bytes der
// eigentlichen Datei laufen ausschließlich über den vom Browser
// aufgebauten WebRTC-DataChannel.
const p2pSignalRooms = new Map(); // token → Set<ws>
const P2P_SIGNAL_MAX_FRAME = 65_536;

function p2pSignalLookupToken(tokenStr) {
  const rows = db.exec(
    `SELECT file_id, sender_aregoland_id, sender_pubkey_fingerprint,
            expires_at, revoked_at
       FROM user_cloud_share_tokens
      WHERE token = ?
      LIMIT 1`,
    [tokenStr],
  );
  if (!rows.length || !rows[0].values.length) return null;
  const [fileId, senderId, fingerprint, expiresAt, revokedAt] = rows[0].values[0];
  return { fileId, senderId, fingerprint, expiresAt, revokedAt };
}

function handleP2pSignalConnection(ws, req) {
  // URL kann einen Query-String haben (für späteres `?role=sender|receiver`);
  // wir nehmen nur das Pfad-Segment.
  const url = req.url || '';
  const pathOnly = url.split('?')[0];
  const match = pathOnly.match(/^\/p2p-signal\/([A-Za-z0-9_-]{8,128})$/);
  if (!match) {
    ws.close(4400, 'invalid_token_format');
    return;
  }
  const tokenStr = match[1];
  const meta = p2pSignalLookupToken(tokenStr);
  if (!meta) {
    ws.close(4404, 'token_not_found');
    return;
  }
  if (meta.revokedAt) {
    ws.close(4410, 'token_revoked');
    return;
  }
  if (typeof meta.expiresAt === 'string' && Date.parse(meta.expiresAt) < Date.now()) {
    ws.close(4410, 'token_expired');
    return;
  }

  let room = p2pSignalRooms.get(tokenStr);
  if (!room) {
    room = new Set();
    p2pSignalRooms.set(tokenStr, room);
  }
  room.add(ws);

  // Begrüßung mit Datei-/Sender-Metadaten — Empfänger zeigt das in der UI an,
  // bevor er sein Offer schickt. Server-Bytes bleiben außen vor.
  try {
    ws.send(JSON.stringify({
      type: 'p2p_signal_ready',
      file_id: meta.fileId,
      sender_aregoland_id: meta.senderId,
      sender_pubkey_fingerprint: meta.fingerprint,
      expires_at: meta.expiresAt,
      peer_count: room.size,
    }));
  } catch { /* ignore */ }

  // Allen anderen Peers mitteilen, dass ein neuer Peer da ist — Sender-Gerät
  // wartet auf dieses Ereignis, um sein Offer zu erzeugen.
  for (const peer of room) {
    if (peer === ws || peer.readyState !== 1) continue;
    try {
      peer.send(JSON.stringify({ type: 'p2p_signal_peer_joined', peer_count: room.size }));
    } catch { /* ignore */ }
  }

  ws.on('message', (raw, isBinary) => {
    // Größen-Cap gegen Daten-Tunnelung durch den Signal-Kanal.
    const size = raw && typeof raw.length === 'number' ? raw.length : 0;
    if (size > P2P_SIGNAL_MAX_FRAME) {
      try { ws.close(4413, 'frame_too_large'); } catch {}
      return;
    }
    const current = p2pSignalRooms.get(tokenStr);
    if (!current) return;
    for (const peer of current) {
      if (peer === ws || peer.readyState !== 1) continue;
      try { peer.send(raw, { binary: isBinary }); } catch { /* ignore */ }
    }
  });

  const cleanup = () => {
    const current = p2pSignalRooms.get(tokenStr);
    if (!current) return;
    current.delete(ws);
    if (current.size === 0) {
      p2pSignalRooms.delete(tokenStr);
    } else {
      for (const peer of current) {
        if (peer.readyState !== 1) continue;
        try { peer.send(JSON.stringify({ type: 'p2p_signal_peer_left', peer_count: current.size })); } catch {}
      }
    }
  };
  ws.on('close', cleanup);
  ws.on('error', cleanup);
}

wss.on('connection', (ws, req) => {
  // ── Aufgabe 1263c: Heartbeat-State — gilt für alle WS-Pfade ────────────────
  // `isAlive` wird im 30-s-Tick (siehe oben bei `WebSocketServer`-Init) auf
  // `false` gesetzt und ein `ping()` versendet. Der Client antwortet
  // protokoll-intern mit `pong` (ohne dass App-Code etwas tun muss), wir
  // setzen das Flag hier zurück auf `true`. Bleibt es bis zum nächsten Tick
  // `false`, terminiert der Heartbeat-Loop die Verbindung. P2P-Signal-Bridge
  // bekommt das mit (halb-offene Token-Räume würden sonst auch hängen).
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  // ── Aufgabe 1254a: P2P-Signal-Bridge — eigener Handler ohne Aregoland-Auth ─
  if ((req.url || '').split('?')[0].startsWith('/p2p-signal/')) {
    handleP2pSignalConnection(ws, req);
    return;
  }

  let roomId = null;
  let presenceId = null;      // eigene aregolandId für Presence
  let watchIds = [];           // aregolandIds die beobachtet werden

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    // ── Aufgabe 1227c: Aregoland-Desktop Relay-Antworten ────────────────────
    // Tauri-Seite sendet diese Typen während eines Live-Relays. Wir routen
    // sie nach `request_id` direkt an die wartende HTTP-Response-Logik. Jede
    // anderweitige Nachrichten-Verarbeitung wird übersprungen — Relay-
    // Antworten sind nicht Room-bound.
    if (msg.type === 'desktop_relay_ack' || msg.type === 'desktop_relay_chunk'
        || msg.type === 'desktop_relay_done') {
      const relay = desktopRelays.get(String(msg.request_id || ''));
      if (relay && typeof relay.onMessage === 'function') {
        try { relay.onMessage(msg); } catch (err) {
          console.error('[Cloud-1227c] relay-onMessage:', err.message);
        }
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

        // Aufgabe 1208: Permanent-Bann — gebannte ID (oder EUDI-Hash-Match)
        // darf gar nicht erst in den Call-Raum.
        const callBan = findActiveSpaceBan(spaceId, session.aregoland_id);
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
        const callBlock = findActiveSoftBlock(session.aregoland_id, 'space-call', spaceId);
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

        // Kinderschutz: calls_enabled prüfen + per-User-Teilnehmer-Cap.
        // Beide Caps gelten zusammen: Server gated immer mit dem kleineren Wert
        // aus globalem 8er-Limit (Aufgabe 25) und Kinderschutz-Setting (24d).
        let effectiveCap = MAX_SPACE_CALL_PARTICIPANTS;
        const authRows = db.exec(
          `SELECT calls_enabled, max_call_participants FROM user_auth WHERE aregoland_id = ?`,
          [session.aregoland_id]
        );
        if (authRows.length && authRows[0].values.length) {
          const [callsEnabled, maxParticipants] = authRows[0].values[0];
          if (!callsEnabled) {
            ws.send(JSON.stringify({ type: 'space_call_error', error: 'calls_disabled', message: 'Anrufe sind deaktiviert' }));
            return;
          }
          if (Number.isFinite(maxParticipants) && maxParticipants > 0) {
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
            participants: new Map(), // aregolandId → WebSocket
            moderatorId: session.aregoland_id,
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
        const prevWs = call.participants.get(session.aregoland_id);
        if (prevWs === ws) {
          // Exakt dieselbe WS joint doppelt — echter Doppel-Join, abweisen.
          ws.send(JSON.stringify({ type: 'space_call_error', error: 'already_joined', message: 'Bereits im Call' }));
          return;
        }
        const isReregister = prevWs !== undefined;

        // Auch in normales Room-System eintragen (für Relay)
        room.add(ws);
        call.participants.set(session.aregoland_id, ws);

        // Alte WS erst nach dem Platz-Wechsel kappen, damit deren close-Handler
        // den (jetzt der neuen WS gehörenden) Teilnehmer nicht mehr entfernt.
        if (isReregister) {
          try { prevWs.close(4002, 'Replaced by reconnect'); } catch {}
        }

        // Aktuelle Teilnehmer-Liste erstellen
        const participantList = Array.from(call.participants.keys());

        // Aufgabe 25: Calls sind Mesh-only (kein SFU-Switch mehr). Der `mode`
        // bleibt im Payload, ist aber konstant 'mesh' — der Client behält den
        // bestehenden Pfad, ein Auto-Switch zu LiveKit findet nicht mehr statt.
        const joinedPayload = JSON.stringify({
          type: 'space_call_joined',
          spaceId,
          participants: participantList,
          moderatorId: call.moderatorId,
          startTime: call.startTime,
          mode: 'mesh',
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
            aregolandId: session.aregoland_id,
            participantCount: call.participants.size,
            mode: 'mesh',
          });
          for (const [id, peer] of call.participants) {
            if (id !== session.aregoland_id && peer.readyState === 1) peer.send(joinMsg);
          }
          fanOutSpaceCallToInfra(spaceId, joinMsg, ws);
        }
        return;
      }

      const limit   = isInbox || isDeviceSync ? 50 : (isSpaceChat || isSpaceMeta) ? 500 : 2;
      if (room.size >= limit) { ws.close(1008, 'Room full'); return; }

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
          const joinBan = findActiveSpaceBan(bannedSpaceId, joinSession.aregoland_id);
          if (joinBan) {
            try {
              ws.send(JSON.stringify({ type: 'space_ban_blocked', space_id: joinBan.space_id, set_at: joinBan.set_at }));
            } catch {}
            return;
          }
        }
      }

      room.add(ws);
      ws.send(JSON.stringify({ type: 'joined', peers: room.size }));
      for (const peer of room) {
        if (peer !== ws && peer.readyState === 1)
          peer.send(JSON.stringify({ type: 'peer_joined' }));
      }

      // Inbox / Space-Chat / Space-Meta / Device-Sync: gepufferte Nachrichten sofort ausliefern
      if (isInbox || isSpaceChat || isSpaceMeta || isDeviceSync) {
        const pending = inboxPending.get(roomId);
        if (pending?.length) {
          const now = Date.now();
          for (const { text, expires } of pending) {
            if (expires > now && ws.readyState === 1) ws.send(text);
          }
          inboxPending.delete(roomId);
        }
        // Persistierte child_profile_sync Messages aus SQLite ausliefern
        if (isInbox) {
          const targetId = roomId.replace('inbox:', '');
          const rows = db.exec(`SELECT id, payload FROM pending_child_sync WHERE target_id = ? ORDER BY id ASC`, [targetId]);
          if (rows.length && rows[0].values.length) {
            for (const [id, payload] of rows[0].values) {
              if (ws.readyState === 1) ws.send(payload);
            }
          }
          // Anruf-Erlaubnis-Scheine (84a) ausliefern UND sofort löschen (delete-on-deliver).
          const permitRows = db.exec(`SELECT id, payload FROM pending_call_permits WHERE contact_id = ? ORDER BY id ASC`, [targetId]);
          if (permitRows.length && permitRows[0].values.length) {
            const permitIds = [];
            for (const [id, payload] of permitRows[0].values) {
              if (ws.readyState === 1) ws.send(payload);
              permitIds.push(id);
            }
            if (permitIds.length) {
              db.run(`DELETE FROM pending_call_permits WHERE id IN (${permitIds.map(() => '?').join(',')})`, permitIds);
            }
          }
        }
      }
      return;
    }

    // ── Auth Handshake — zentrale Authentifizierung beim Connect ────────────
    if (msg.type === 'auth') {
      const aregolandId = String(msg.aregolandId ?? '').slice(0, 64);
      if (!aregolandId) {
        ws.send(JSON.stringify({ type: 'auth_error', error: 'missing_id', message: 'Aregoland-ID fehlt' }));
        ws.close(4001, 'Missing aregolandId');
        return;
      }

      // 1137a: Tombstone-Check. Eine ID, die per Konto-Reset/Auto-Cleanup
      // entsorgt wurde, wird nicht resurrected — auch nicht durch ein offline-Gerät,
      // das den privaten Schlüssel noch hat. Der Client triggert daraufhin Auto-Reset.
      if (isAregolandIdTombstoned(aregolandId)) {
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
      const fskStufe = Math.max(reportedFsk, getAccountFsk(aregolandId));
      const now = new Date().toISOString();

      db.run(`
        INSERT INTO user_auth (aregoland_id, fsk_stufe, letzter_heartbeat)
        VALUES (?, ?, ?)
        ON CONFLICT(aregoland_id) DO UPDATE SET
          fsk_stufe = MAX(user_auth.fsk_stufe, excluded.fsk_stufe),
          letzter_heartbeat = excluded.letzter_heartbeat
      `, [aregolandId, fskStufe, now]);

      // Aufgabe 287/288: Eigentümer-Nachweis für den WS-auth-Handshake. Eine
      // ECDSA-Signatur über `<id>auth<ts>` (ts frisch, ±5 min gegen Replay),
      // geprüft gegen den Verzeichnis-Schlüssel ODER — für IDs, die nicht im
      // Verzeichnis stehen (Kinder, 1186d) bzw. beim Erst-Eintrag — gegen den
      // mitgelieferten, selbst-zertifizierenden Public-Key (deriveAregolandIdFromJwk).
      // Mechanik identisch zu 280/281/282. authOwner steuert ZWEI Seiten desselben
      // Handshakes: die SCHREIB-Seite (288, Anker-Schlüssel setzen, gleich unten)
      // und die LESE-Seite (287, sensible Felder im auth_ok, weiter unten).
      let authOwner = false;
      {
        const sig = typeof msg.signature === 'string' ? msg.signature : null;
        const ts = msg.timestamp != null ? String(msg.timestamp) : null;
        const tsNum = ts != null ? Number(ts) : NaN;
        if (sig && ts && Number.isFinite(tsNum) && Math.abs(Date.now() - tsNum) <= 5 * 60 * 1000) {
          const dataToVerify = aregolandId + 'auth' + ts;
          if (await verifyEcdsaSignature(aregolandId, sig, dataToVerify)) {
            authOwner = true;
          } else if (msg.publicKeyJwk) {
            try {
              const derived = await deriveAregolandIdFromJwk(msg.publicKeyJwk);
              // Aufgabe 283: selbst-zertifizierender Pfad — der Fingerabdruck muss
              // die ID ergeben UND, sobald ein Anker existiert, EXAKT dem
              // verankerten Schlüssel gleichen. So wird eine 48-Bit-Kollisions-
              // Fälschung trotz passendem ID-Hash abgewiesen. Ohne Anker (allerter
              // Kontakt) gilt Vertrauen-beim-Erstkontakt; der Anker wird gleich
              // unten gesetzt.
              if (aregolandIdSelfCertifies(derived, aregolandId)
                && keyAllowedByAnchor(aregolandId, msg.publicKeyJwk)
                && await verifyEcdsaSignatureWithJwk(msg.publicKeyJwk, sig, dataToVerify)) {
                authOwner = true;
              }
            } catch {}
          }
        }
      }

      // Public Key in user_directory speichern (für Familien-Kontaktaustausch)
      // Sub e Phase 1: Klon-Erkennung — sobald für eine Aregoland-ID ein public_key_jwk
      // hinterlegt ist, ist dieser monoton (kein legitimer Wechsel ohne neue Aregoland-ID,
      // siehe Multi-Device + EUDI-Recovery in Sub b). Eintreffender Mismatch = Klon-Versuch
      // → Auth ablehnen. Sub f hängt hier den intrusion_alert-Push an.
      if (msg.publicKeyJwk) {
        const existingKey = db.exec(
          `SELECT public_key_jwk FROM user_directory WHERE aregoland_id = ?`, [aregolandId]
        );
        if (existingKey.length && existingKey[0].values.length && existingKey[0].values[0][0]) {
          let stored = null;
          try { stored = JSON.parse(existingKey[0].values[0][0]); } catch {}
          if (stored && !jwkPublicKeyEquals(stored, msg.publicKeyJwk)) {
            // Sub f: intrusion_alert an alle online verknüpften Geräte des Eigentümers
            try {
              const ownerEudi = findEudiHashForAregolandId(aregolandId);
              if (ownerEudi) {
                const ip =
                  (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) ||
                  req.socket?.remoteAddress ||
                  null;
                const userAgent = req.headers['user-agent']?.toString().slice(0, 200) || null;
                pushIntrusionAlert(ownerEudi, aregolandId, { ip, userAgent }, 'public_key_mismatch');
              }
            } catch {}
            ws.send(JSON.stringify({
              type: 'auth_error',
              error: 'public_key_mismatch',
              message: 'Sicherheitsprüfung fehlgeschlagen — diese Aregoland-ID gehört zu einem anderen Schlüsselpaar.',
            }));
            ws.close(4003, 'Public key mismatch');
            return;
          }
        }
        // Aufgabe 288: Den Verzeichnis-/Anker-Schlüssel NUR mit Eigentümer-Nachweis
        // setzen. Bisher schrieb jeder Erst-Connect den Anker-Key ungeprüft (nur
        // Klon-Monotonie) — wer eine fremde ID kannte, deren Verzeichnis-Eintrag
        // noch keinen Key hatte, konnte so den Anker besetzen und sich als das
        // Opfer ausgeben (Identitäts-Übernahme, gleiche Klasse wie 282 über den
        // WS-Pfad). Ohne gültige Signatur (authOwner=false) wird kein Schlüssel
        // angelegt/überschrieben; die Klon-Erkennung oben bleibt als zusätzlicher
        // Riegel. Legitime Anmeldung/Erst-Registrierung schickt die Signatur mit.
        if (authOwner) {
          db.run(
            `INSERT INTO user_directory (aregoland_id, display_name, public_key_jwk, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(aregoland_id) DO UPDATE SET
               display_name = COALESCE(NULLIF(excluded.display_name, ''), user_directory.display_name),
               public_key_jwk = excluded.public_key_jwk,
               updated_at = excluded.updated_at`,
            [aregolandId, msg.displayName ?? '', JSON.stringify(msg.publicKeyJwk), now]
          );
          // Aufgabe 283: Voll-starken Anker beim ersten authentifizierten WS-Login
          // setzen (Plan A — jede Identität, nicht nur Kinder). Das passiert direkt
          // nach Identitäts-Erzeugung und VOR jeder Verwalter-Verknüpfung, schließt
          // also das Erstkontakt-Fenster für Kinder komplett. Erster-gewinnt: ein
          // bereits gesetzter Anker bleibt unangetastet. Im Gegensatz zum
          // Verzeichnis-Eintrag oben läuft der Anker NICHT nach 3 Tagen ab.
          setIdentityKeyAnchorIfAbsent(aregolandId, msg.publicKeyJwk);
        }
      }

      // Session speichern
      const session = { aregoland_id: aregolandId, fsk_stufe: fskStufe };
      // 1227c: Aregoland-Desktop-Sessions zusätzlich in desktopSessions
      // registrieren, damit Cross-Device-Bridge-Anfragen die richtige WS
      // finden. Anfragen-Backlog wird im selben Schritt an die Anfrager-Inboxen
      // zurückgespielt.
      if (msg.client_type === 'aregoland-desktop') {
        session.client_type = 'aregoland-desktop';
        registerDesktopSession(aregolandId, ws);
      }
      wsSessions.set(ws, session);
      sessionsByAregolandId.set(aregolandId, session);
      presenceId = aregolandId;

      // last_seen_at auf eudi_identity_link aktualisieren (Aufgabe 1070, Sub a)
      const eudiHashOfId = findEudiHashForAregolandId(aregolandId);
      if (eudiHashOfId) touchIdentityLastSeen(eudiHashOfId, aregolandId);

      // Hidden-Presence: wenn User seinen Status verbirgt
      const hideOnline = !!msg.hideOnlineStatus;
      if (hideOnline) {
        hiddenPresenceUsers.add(presenceId);
      } else {
        hiddenPresenceUsers.delete(presenceId);
      }

      // 1332: `onlineUsers` ist die Routing-Tabelle für Inbox-Delivery
      // (deliverToInbox, Familien-Pushes, etc.) — nicht die Sichtbarkeits-
      // Tabelle für andere Nutzer. Diese Trennung ist neu: vorher hat
      // hideOnline auch das Eintragen in onlineUsers verhindert, mit dem
      // Effekt dass deliverToInbox für jeden hidden-online-Empfänger auf den
      // storePending-Puffer fiel — und der Empfänger den Sym-Pairing-Push
      // erst beim nächsten Inbox-Rejoin (Reconnect, Foreground-Trigger) bekam.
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
      for (const id of requestedWatchIds) {
        if (hiddenPresenceUsers.has(id)) {
          statuses[id] = null; // Status versteckt → Indicator komplett ausblenden
        } else {
          const sockets = onlineUsers.get(id);
          statuses[id] = !!(sockets && sockets.size > 0);
        }
      }

      // Kind-Status aus user_auth ermitteln (guardian_1/guardian_2 + nickname_self_edit)
      const authRows = db.exec(`SELECT guardian_1, guardian_2, nickname_self_edit FROM user_auth WHERE aregoland_id = ?`, [aregolandId]);
      const v1 = authRows.length ? authRows[0].values[0][0] : null;
      const v2 = authRows.length ? authRows[0].values[0][1] : null;
      const nickSelfEdit = authRows.length ? !!authRows[0].values[0][2] : false;
      const guardians = [v1, v2].filter(Boolean);
      const istKind = guardians.length > 0;

      // Verknüpfte Kinder dieses Nutzers (als Elternteil) — inkl. Namen.
      // Aufgabe 79: gegen ALLE verknüpften Geräte desselben EUDI-Hashes matchen.
      const guardianIds = [...getLinkedAregolandIds(aregolandId)];
      const guardianPlaceholders = guardianIds.map(() => '?').join(',');
      const linkedRows = db.exec(
        `SELECT ua.aregoland_id, ua.fsk_stufe, ua.nickname_self_edit,
                COALESCE(ud.first_name, '') AS first_name,
                COALESCE(ud.last_name, '') AS last_name,
                COALESCE(ud.nickname, '') AS nickname,
                COALESCE(ud.display_name, '') AS display_name
         FROM user_auth ua
         LEFT JOIN user_directory ud ON ud.aregoland_id = ua.aregoland_id
         WHERE ua.guardian_1 IN (${guardianPlaceholders}) OR ua.guardian_2 IN (${guardianPlaceholders})`,
        [...guardianIds, ...guardianIds]
      );
      const linkedChildren = linkedRows.length ? linkedRows[0].values.map(r => ({
        child_id: r[0], fsk_stufe: r[1], nickname_self_edit: !!r[2],
        firstName: r[3], lastName: r[4], nickname: r[5], displayName: r[6],
      })) : [];

      // Familien-Kontakte sammeln (Verwalter + Kinder) — mit Public Keys für automatische Kontakt-Verknüpfung
      const familyIds = [...guardians, ...linkedChildren.map(c => c.child_id)].filter(Boolean);
      let familyContacts = [];
      if (familyIds.length > 0) {
        const placeholders = familyIds.map(() => '?').join(',');
        const famRows = db.exec(
          `SELECT aregoland_id, display_name, first_name, last_name, public_key_jwk
           FROM user_directory WHERE aregoland_id IN (${placeholders})`,
          familyIds
        );
        if (famRows.length && famRows[0].values.length) {
          familyContacts = famRows[0].values
            .filter(r => r[4]) // nur mit Public Key
            .map(r => ({
              aregolandId: r[0],
              displayName: [r[2], r[3]].filter(Boolean).join(' ') || r[1] || r[0],
              publicKeyJwk: JSON.parse(r[4]),
            }));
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

      // Auth bestätigen. Unsensible Konto-Felder immer; sensible Felder nur an den
      // nachgewiesenen Eigentümer.
      ws.send(JSON.stringify({
        type: 'auth_ok',
        aregoland_id: aregolandId,
        fsk_stufe: fskStufe,
        nickname_self_edit: nickSelfEdit,
        statuses,
        ...(authOwner ? {
          is_child: istKind,
          guardians,
          linked_children: linkedChildren,
          family_contacts: familyContacts,
        } : {}),
      }));

      // Allen die MICH beobachten mitteilen dass ich online bin (nur wenn nicht versteckt)
      if (!hideOnline) {
        const myWatchers = presenceWatchers.get(presenceId);
        if (myWatchers) {
          const update = JSON.stringify({ type: 'presence_update', statuses: { [presenceId]: true } });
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
        // Aufgabe 1217 Sub d: gepufferte Raum-Pakete (24h-Inbox-Relay) sofort
        // an den frisch verbundenen Knoten nachreichen, gefiltert nach
        // scoped_rooms. Damit übernimmt der Knoten den Replay-Verkehr für
        // offline Mitglieder, ohne dass diese am Inbox-Puffer hängen.
        try { replayPendingToNode(ws, node.space_id, node.scoped_rooms); } catch {}
      }).catch((err) => {
        console.error('[Node-1217b] node_auth verify fehlgeschlagen:', err.message);
        try {
          ws.send(JSON.stringify({ type: 'node_auth_error', error: 'verify_failed' }));
          ws.close(4005, 'Node auth verify failed');
        } catch {}
      });
      return;
    }

    // ── Netzwerk-Helfer Sub/Unsub (Aufgabe 50, Card 2.4.22) ──────────────────
    //
    // Ein bereits per `auth` authentifiziertes Mitglieder-Gerät meldet sich als
    // opportunistischer Helfer für ein Haus an. Anders als Knoten brauchen
    // Helfer keine eigene Identitäts-Schicht — die WS ist bereits eine
    // User-Session. Zur Absicherung gegen fremde IDs signiert das Gerät
    // `helper-sub|<space_id>|<aregoland_id>|<timestamp>` mit dem User-Identity-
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
      const dataToVerify = `helper-sub|${spaceId}|${session.aregoland_id}|${ts}`;
      verifyEcdsaSignature(session.aregoland_id, String(sig), dataToVerify).then((valid) => {
        if (!valid) {
          ws.send(JSON.stringify({ type: 'helper_sub_error', error: 'invalid_signature', space_id: spaceId }));
          return;
        }
        let helper = wsHelperSessions.get(ws);
        if (!helper) {
          helper = { aregoland_id: session.aregoland_id, space_ids: new Set() };
          wsHelperSessions.set(ws, helper);
        }
        helper.space_ids.add(spaceId);
        if (!helperSocketsBySpaceId.has(spaceId)) helperSocketsBySpaceId.set(spaceId, new Set());
        helperSocketsBySpaceId.get(spaceId).add(ws);
        ws.send(JSON.stringify({ type: 'helper_sub_ok', space_id: spaceId }));
        // Gepufferten Haus-Verkehr nachreichen — der Helfer übernimmt damit
        // sofort den Replay-Puffer für offline Mitglieder.
        try { replayPendingToHelper(ws, spaceId); } catch {}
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
        // 1332: onlineUsers bleibt unverändert, damit deliverToInbox den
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
          const update = JSON.stringify({ type: 'presence_update', statuses: { [presenceId]: true } });
          for (const w of myWatchers) {
            if (w !== ws && w.readyState === 1) w.send(update);
          }
        }
        // Aktuelle Statuses an Client senden
        const statuses = {};
        for (const id of watchIds) {
          if (hiddenPresenceUsers.has(id)) {
            statuses[id] = null;
          } else {
            const s = onlineUsers.get(id);
            statuses[id] = !!(s && s.size > 0);
          }
        }
        ws.send(JSON.stringify({ type: 'presence_update', statuses }));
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
        child_id: session.aregoland_id,
        action: String(msg.action ?? '').slice(0, 50),
        details: String(msg.details ?? '').slice(0, 200),
      });

      // An alle Verwalter senden (online oder inbox-puffer)
      for (const parentId of session.guardians) {
        const parentSockets = onlineUsers.get(parentId);
        if (parentSockets?.size) {
          for (const pw of parentSockets) {
            if (pw.readyState === 1) pw.send(notify);
          }
        } else {
          // Verwalter offline → in Inbox zwischenspeichern
          storePending(`inbox:${parentId}`, Buffer.from(notify));
        }
      }

      // Kind bekommt Bestätigung dass Anfrage gesendet wurde
      ws.send(JSON.stringify({ type: 'child_action_pending', request_id: requestId }));
      return;
    }

    // ── Kind reicht fremde Kontaktanfrage an Verwalter weiter (302 — Bridge) ──
    // Eine fremde Person versucht ein gelocktes Kind (4.9-Hardlock) zu erreichen.
    // Das Kind-Gerät führt KEINE Inbox, sondern reicht die Anfrage über seine
    // bereits authentifizierte Sitzung an den Server. Wir fächern sie via
    // pushToGuardianDevices an ALLE Verwalter-Geräte auf (online WS +
    // 24-h-Offline-Inbox), damit der Verwalter sie cross-device in FamilyTab
    // sieht und annehmen/ablehnen kann. child_id stammt aus der authentifizierten
    // Sitzung — kein Vertrauen auf vom Client gesetzte Felder, keine Signatur
    // (und damit kein Passkey-Touch) pro Anfrage nötig. Fail-closed: ohne den
    // signierten approve-contact-Pfad (4.9/297) kommt nie ein Kontakt durch.
    if (msg.type === 'stranger_request') {
      const session = wsSessions.get(ws);
      if (!session?.is_child || !session.guardians?.length) return;
      const fromId = String(msg.from_aregoland_id ?? '').slice(0, 64);
      if (!fromId) return;
      const kind = msg.kind === 'call' ? 'call' : 'message';
      const fromKey = (msg.from_public_key_jwk && typeof msg.from_public_key_jwk === 'object')
        ? msg.from_public_key_jwk : null;
      const notify = JSON.stringify({
        type: 'child_stranger_request',
        child_id: session.aregoland_id,
        from_aregoland_id: fromId,
        from_display_name: String(msg.from_display_name ?? '').slice(0, 80),
        from_public_key_jwk: fromKey,
        kind,
        preview: kind === 'message' ? String(msg.preview ?? '').slice(0, 80) : undefined,
        received_at: Date.now(),
      });
      for (const parentId of session.guardians) {
        pushToGuardianDevices(parentId, notify);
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

      const childSockets = onlineUsers.get(childId);
      if (childSockets?.size) {
        for (const cw of childSockets) {
          if (cw.readyState === 1) cw.send(notify);
        }
      } else {
        storePending(`inbox:${childId}`, Buffer.from(notify));
      }
      return;
    }

    // ── Verwalter sendet Kind-Profil (P2P-Sync) ───────────────────────────────
    if (msg.type === 'child_profile_sync') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const childId = String(msg.child_id ?? '');
      if (!childId) return;

      // Prüfen ob Sender tatsächlich Verwalter ist
      const rows = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE aregoland_id = ?`, [childId]);
      if (!rows.length || !rows[0].values.length) return;
      const [v1, v2] = rows[0].values[0];
      if (!isGuardianMatch(session.aregoland_id, v1, v2)) return;

      // Profildaten weiterleiten an Kind + anderen Verwalter
      const payload = JSON.stringify({
        type: 'child_profile_sync',
        child_id: childId,
        from: session.aregoland_id,
        profile: msg.profile ?? {},
      });

      // Aufgabe 79 (Sub b): an Kind UND beide Verwalter inkl. ALLER ihrer
      // verknüpften Geräte zustellen, nicht nur an die eine gespeicherte ID.
      const targets = new Set();
      for (const base of [childId, v1, v2]) {
        if (!base) continue;
        for (const id of getLinkedAregolandIds(base)) targets.add(id);
      }
      targets.delete(session.aregoland_id);
      for (const targetId of targets) {
        // Persist to SQLite for reliable delivery
        db.run(
          `INSERT INTO pending_child_sync (target_id, child_id, from_id, payload, created_at) VALUES (?, ?, ?, ?, datetime('now'))`,
          [targetId, childId, session.aregoland_id, payload]
        );
        // Try immediate delivery
        const sockets = onlineUsers.get(targetId);
        if (sockets) {
          for (const s of sockets) {
            if (s.readyState === 1) s.send(payload);
          }
        }
      }
      return;
    }

    // ── ACK für child_profile_sync — erst nach ACK aus SQLite löschen ────────
    if (msg.type === 'child_profile_sync_ack') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const childId = String(msg.child_id ?? '');
      if (!childId) return;
      db.run(`DELETE FROM pending_child_sync WHERE target_id = ? AND child_id = ?`, [session.aregoland_id, childId]);
      return;
    }

    // ── Kind sendet erlaubte Profiländerungen (Self-Edit) ────────────────────
    if (msg.type === 'child_profile_self_edit') {
      const session = wsSessions.get(ws);
      if (!session?.is_child || !session.guardians?.length) return;

      // FSK prüfen für Berechtigungen
      const fskRows = db.exec(`SELECT fsk_stufe FROM user_auth WHERE aregoland_id = ?`, [session.aregoland_id]);
      const fskLevel = fskRows.length && fskRows[0].values.length ? fskRows[0].values[0][0] : 6;

      // Nur erlaubte Felder durchlassen
      const allowed = { nickname: msg.profile?.nickname };
      if (fskLevel >= 16) {
        allowed.socialLinks = msg.profile?.socialLinks;
        allowed.contactEntries = msg.profile?.contactEntries;
      }

      const payload = JSON.stringify({
        type: 'child_profile_self_edit',
        child_id: session.aregoland_id,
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
      if (!call || !call.participants.has(session.aregoland_id)) return;
      const payload = JSON.stringify({
        type: 'space_call_sdp',
        spaceId,
        fromId: session.aregoland_id,
        targetId,
        sdp: msg.sdp,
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
      if (!call || !call.participants.has(session.aregoland_id)) return;
      const payload = JSON.stringify({
        type: 'space_call_ice',
        spaceId,
        fromId: session.aregoland_id,
        targetId,
        candidate: msg.candidate,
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
      if (!call || !call.participants.has(session.aregoland_id)) return;

      const leavingId = session.aregoland_id;
      call.participants.delete(leavingId);

      // Moderator-Übergabe wenn Moderator verlässt
      if (call.moderatorId === leavingId && call.participants.size > 0) {
        call.moderatorId = call.participants.keys().next().value;
      }

      const leaveMsg = JSON.stringify({
        type: 'space_call_participant_left',
        spaceId,
        aregolandId: leavingId,
        participantCount: call.participants.size,
        moderatorId: call.moderatorId,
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

      // Auch aus Room-System entfernen
      if (roomId?.startsWith('space-call:')) {
        const room = rooms.get(roomId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) rooms.delete(roomId);
        }
        roomId = null;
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
      if (!call || call.moderatorId !== session.aregoland_id) return;
      const payload = JSON.stringify({
        type: 'space_call_muted_by_moderator',
        spaceId,
        targetId,
        moderatorId: session.aregoland_id,
        track: msg.track ?? 'audio', // 'audio' | 'video'
      });
      const targetWs = call.participants.get(targetId);
      if (targetWs?.readyState === 1) targetWs.send(payload);
      fanOutSpaceCallToInfra(spaceId, payload, ws);
      return;
    }

    // ── Space Slot Booked (Bestätigung an Moderator + Buchender) ─────────
    if (msg.type === 'space_slot_booked') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const targetAregolandIds = Array.isArray(msg.targetAregolandIds) ? msg.targetAregolandIds.map(String) : [];
      if (!spaceId || targetAregolandIds.length === 0) return;

      const payload = JSON.stringify({
        type: 'space_slot_booked',
        spaceId,
        templateId: msg.templateId ?? '',
        slotId: msg.slotId ?? '',
        bookedBy: session.aregoland_id,
      });

      for (const targetId of targetAregolandIds) {
        if (targetId === session.aregoland_id) continue; // Nicht an sich selbst
        const targetSockets = onlineUsers.get(targetId);
        if (targetSockets && targetSockets.size > 0) {
          for (const s of targetSockets) {
            if (s.readyState === 1) s.send(payload);
          }
        } else {
          storePending(`inbox:${targetId}`, Buffer.from(payload));
        }
      }
      return;
    }

    // ── Space Booking Request (Anfrage → Push an Moderator) ──────────────
    if (msg.type === 'space_booking_request') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const moderatorAregolandId = String(msg.moderatorAregolandId ?? '');
      if (!spaceId || !moderatorAregolandId) return;

      const payload = JSON.stringify({
        type: 'space_booking_request',
        spaceId,
        templateId: msg.templateId ?? '',
        requestId: msg.requestId ?? '',
        requestedBy: session.aregoland_id,
        preferredTimes: msg.preferredTimes ?? [],
        message: String(msg.message ?? '').slice(0, 500),
      });

      const targetSockets = onlineUsers.get(moderatorAregolandId);
      if (targetSockets && targetSockets.size > 0) {
        for (const s of targetSockets) {
          if (s.readyState === 1) s.send(payload);
        }
      } else {
        storePending(`inbox:${moderatorAregolandId}`, Buffer.from(payload));
      }
      return;
    }

    // ── Space Slot Reminder (konfigurierbar 10/30/60 min vor Termin) ─────
    if (msg.type === 'space_slot_reminder') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const targetAregolandId = String(msg.targetAregolandId ?? '');
      if (!targetAregolandId) return;

      const payload = JSON.stringify({
        type: 'space_slot_reminder',
        spaceId: msg.spaceId ?? '',
        templateId: msg.templateId ?? '',
        slotId: msg.slotId ?? '',
        title: String(msg.title ?? '').slice(0, 200),
        startTime: msg.startTime ?? '',
        reminderMinutes: msg.reminderMinutes ?? 10,
      });

      const targetSockets = onlineUsers.get(targetAregolandId);
      if (targetSockets && targetSockets.size > 0) {
        for (const s of targetSockets) {
          if (s.readyState === 1) s.send(payload);
        }
      } else {
        storePending(`inbox:${targetAregolandId}`, Buffer.from(payload));
      }
      return;
    }

    if (msg.type === 'space_call_kick') {
      const session = wsSessions.get(ws);
      if (!session) return;
      const spaceId = String(msg.spaceId ?? '');
      const targetId = String(msg.targetId ?? '');
      const call = spaceCalls.get(spaceId);
      if (!call || call.moderatorId !== session.aregoland_id) return;
      const targetWs = call.participants.get(targetId);

      // Gekickten Teilnehmer informieren und entfernen
      const kickedPayload = JSON.stringify({
        type: 'space_call_kicked',
        spaceId,
        targetId,
        moderatorId: session.aregoland_id,
      });
      if (targetWs?.readyState === 1) targetWs.send(kickedPayload);
      call.participants.delete(targetId);

      // Allen verbleibenden Teilnehmern melden
      const kickMsg = JSON.stringify({
        type: 'space_call_participant_left',
        spaceId,
        aregolandId: targetId,
        participantCount: call.participants.size,
        moderatorId: call.moderatorId,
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
    if (!roomId) return;

    const senderSession = wsSessions.get(ws);

    // Aufgabe 1176/1208: Block-Wand für space-chat:/space-meta:/space-call:-
    // Räume. Permanent-Bann hat Vorrang vor Soft-Block; bei Treffer wird der
    // Relay-Pfad nicht ausgeführt, der Sender bekommt einen strukturierten
    // Fehler. Bei space-call ist der Permanent-Bann-Hook bereits oben beim
    // Join scharf — Doppel-Check schadet nicht, falls die WS-Verbindung
    // schon stand bevor der Bann gesetzt wurde.
    if (senderSession && roomId) {
      let blockScope = null;
      let blockSpaceId = null;
      if (roomId.startsWith('space-chat:')) {
        blockScope = 'space-post';
        // Räume: space-chat:<spaceId>:<channelId>
        blockSpaceId = roomId.slice('space-chat:'.length).split(':')[0];
      } else if (roomId.startsWith('space-meta:')) {
        blockScope = 'space-post';
        blockSpaceId = roomId.slice('space-meta:'.length).split(':')[0];
      } else if (roomId.startsWith('space-call:')) {
        blockScope = 'space-call';
        blockSpaceId = roomId.slice('space-call:'.length).split(':')[0];
      }
      if (blockSpaceId) {
        const ban = findActiveSpaceBan(blockSpaceId, senderSession.aregoland_id);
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
        const block = findActiveSoftBlock(senderSession.aregoland_id, blockScope, blockSpaceId);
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
    if (roomId.startsWith('space-chat:') || roomId.startsWith('space-meta:')) {
      const nodeSockets = getScopedNodeSocketsForWsRoom(roomId);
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
        const spaceId = parseSpaceIdFromWsRoom(roomId);
        const helperSockets = getHelperSocketsForSpace(spaceId, ws);
        for (const peer of helperSockets) {
          try { peer.send(text); } catch {}
        }
      }
    }

    const room = rooms.get(roomId);
    if (!room) {
      if (roomId.startsWith('inbox:')) {
        // Multi-Device-Fallback (Aufgabe 1070, Sub a): Ziel-ID offline →
        // an verknüpftes online-Gerät zustellen, das die P2P-Distribution übernimmt.
        const targetId = roomId.slice('inbox:'.length);
        const fallback = getOnlineLinkedFallbackSockets(targetId);
        if (fallback) {
          for (const peer of fallback.sockets) {
            if (peer.readyState === 1) peer.send(text);
          }
        } else {
          storePending(roomId, raw);
        }
        return;
      }
      // Sub d / Aufgabe 50/54: kein Raum existiert. Nur ein persistenter Knoten
      // ersetzt das 24h-Puffern — ein Helfer tut es NICHT. Also puffern, sobald
      // kein Knoten den Verkehr genommen hat (Helfer-Live-Relay ist additiv).
      if (nodeDelivered === 0 && (roomId.startsWith('space-chat:') || roomId.startsWith('space-meta:'))) {
        storePending(roomId, raw);
      }
      return;
    }

    let delivered = 0;
    for (const peer of room) {
      if (peer !== ws && peer.readyState === 1) {
        peer.send(text);
        delivered++;
      }
    }

    if (delivered === 0 && nodeDelivered === 0 && (roomId.startsWith('inbox:') || roomId.startsWith('space-chat:') || roomId.startsWith('space-meta:') || roomId.startsWith('device-sync:'))) {
      if (roomId.startsWith('inbox:')) {
        const targetId = roomId.slice('inbox:'.length);
        const fallback = getOnlineLinkedFallbackSockets(targetId);
        if (fallback) {
          for (const peer of fallback.sockets) {
            if (peer.readyState === 1) peer.send(text);
          }
          return;
        }
      }
      storePending(roomId, raw);
    }
  });

  ws.on('close', () => {
    // 1227c: Desktop-Session-Registry säubern + laufende Relays abreißen.
    // Wenn diese WS zur Tauri-PC-Wolke gehörte, sind alle gerade laufenden
    // HTTP-Pipes (Upload-Empfänger / Download-Sender) tot.
    const closingSession = wsSessions.get(ws);
    if (closingSession?.client_type === 'aregoland-desktop' && closingSession.aregoland_id) {
      unregisterDesktopSession(closingSession.aregoland_id, ws);
    }

    // ── Room Cleanup ─────────────────────────────────────────────────────────
    if (roomId) {
      const room = rooms.get(roomId);
      if (room) {
        room.delete(ws);
        for (const peer of room) {
          if (peer.readyState === 1) peer.send(JSON.stringify({ type: 'peer_left' }));
        }
        if (room.size === 0) rooms.delete(roomId);
      }
    }

    // ── Space-Call Cleanup ──────────────────────────────────────────────────
    if (roomId?.startsWith('space-call:')) {
      const spaceId = roomId.replace('space-call:', '');
      const call = spaceCalls.get(spaceId);
      if (call) {
        const session = wsSessions.get(ws);
        const leavingId = session?.aregoland_id;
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
            aregolandId: leavingId,
            participantCount: call.participants.size,
            moderatorId: call.moderatorId,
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
      // Nur aus sessionsByAregolandId entfernen wenn kein anderer Socket mehr existiert
      const otherSockets = onlineUsers.get(session.aregoland_id);
      if (!otherSockets || otherSockets.size === 0) {
        sessionsByAregolandId.delete(session.aregoland_id);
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
await testStorage();
server.listen(PORT, () => {
  console.log(`[Arego Signaling v5] Port ${PORT} — Presence + Public Spaces Directory`);
});
