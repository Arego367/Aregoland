/**
 * Aregoland — DSGVO-Eigen-Export (Art. 15 + 20), Daten-Teil.
 *
 * Deckblatt 1142n. Vorher gab `GET /account/export/:device_id` vier Tabellen mit
 * `SELECT * WHERE device_id = ?` heraus. Zwei Dinge waren daran falsch:
 *
 *  1. Es war ein GERÄTE-Export. Art. 15 DSGVO knüpft an die PERSON an, nicht an
 *     ein Gerät — wer drei Geräte hatte, bekam drei Teil-Auskünfte, obwohl der
 *     Server über `eudi_identity_link` weiß, welche zusammengehören.
 *  2. Es waren 4 von 40 Tabellen. Unsere eigene Aufbewahrungs-Tabelle
 *     (`Doku/Aregoland.md`, öffentlich auf aregoland.eu/konto-loeschen) nennt 22
 *     Kategorien. Wir sagten jedem Menschen öffentlich, was wir über ihn halten,
 *     und gaben ihm auf Anfrage einen Bruchteil davon.
 *
 * `SELECT *` ist hier ausgebaut, und zwar nicht aus Ordnungsliebe: es war der
 * Weg, auf dem der EUDI-Anker hinausging. Jede neue Spalte verließ ungeprüft den
 * Server. An seiner Stelle steht `EXPORT_TABELLEN` — dort ist JEDE Tabelle der
 * Datenbank und JEDE ihrer Spalten eingeordnet. Was nicht eingeordnet ist, geht
 * auch nicht hinaus, und `account-export-scope.smoke.mjs` wird rot, sobald eine
 * Tabelle oder Spalte auftaucht, die niemand entschieden hat. Nicht verboten,
 * sondern unmöglich gemacht (S12).
 *
 * DIE ZWEI MASSSTÄBE, nach denen hier entschieden wurde (CEO/1142n aus 1142f):
 *
 *   * Wo eine Zeile die ENTSCHEIDUNG EINES ANDEREN MENSCHEN über ihn trägt, geht
 *     sie nicht hinaus.
 *   * Wo nur die KENNUNG EINES DRITTEN stört, fällt die Kennung weg und der Rest
 *     bleibt drin.
 *
 * Zwei Sachen bleiben ganz draußen:
 *
 *   * Der EUDI-Anker — kein Wert, nur die Kategorie mit Zweck und Frist. Aras
 *     (1142): „Das mit EUDI hat da nichts verloren." Herleitung in 1142f Punkt 5:
 *     der Anker wirkt an anderer Stelle wie ein Losungswort, und ein Export ist
 *     eine Datei, die durch fremde Hände geht. Art. 15 ist mit der Kategorie
 *     gedeckt („welche Daten, wozu, wie lange"), den Wert hat sein Gerät ohnehin.
 *   * Die Sperren — siehe SPERREN_KATEGORIE unten.
 *
 * Die Art.-15-Abs.-1-Struktur der Ausgabedatei (Zwecke, Empfänger, Fristen,
 * Rechte …) baut 1142o. Hier stehen nur die Daten.
 */

import { describeAnchorColumns } from './eudi-guard.js';

/**
 * Der EUDI-Anker als Kategorie statt als Wert.
 *
 * Die Frist steht so in der Aufbewahrungs-Tabelle in `Doku/Aregoland.md` und wird
 * von `runRetentionSweep1018` durchgesetzt. Wer sie ändert, ändert sie an beiden
 * Stellen — ein Export, der eine andere Frist zusagt als der Server einhält, ist
 * ein R6-Verstoß.
 */
export const EUDI_KATEGORIE = 'EUDI-Anker vorhanden (Wert nicht im Export) — '
  + 'Zweck: er hält deine Geräte und Profile als EIN Konto zusammen und '
  + 'trägt deine Altersstufe. Frist: solange dein Konto besteht. Löschst '
  + 'du es, bleibt höchstens 6 Monate eine Spur des Ankers übrig, damit '
  + 'du dein Konto wiederbeleben kannst — meldest du denselben Anker '
  + 'vorher neu an, fällt sie sofort. Den Wert selbst hat nur dein Gerät.';

/**
 * Die Sperren: Kategorie genannt, Inhalt nicht — und die Zeile sieht bei JEDEM
 * Menschen gleich aus.
 *
 * Aras (1142m): „Wenn ein Mensch ihn als Kontakt gesperrt hat sowieso nichts
 * anzeigen, nicht mal das er gesperrt ist. Beim Haus das gleiche."
 *
 * Warum trotzdem eine Zeile: Art. 15 Abs. 1 lit. b verlangt die KATEGORIEN der
 * Daten; die Schranke aus Abs. 4 beschränkt nur die Kopie (Abs. 3). Die Kategorie
 * zu verschweigen wäre also selbst ein Verstoß.
 *
 * Warum ein FESTER Text und kein Feld: Alles, was sich zwischen Betroffenen und
 * Nicht-Betroffenen unterscheidet, IST die Auskunft — ein Zähler, ein „keine
 * vorhanden", ein Feld, das nur bei Gesperrten auftaucht, eine 0 bei allen
 * anderen. Auch das Fehlen eines Feldes ist ein Signal. Darum ist dieser String
 * eine Konstante und wird ohne jede Abfrage ausgegeben: die Datenbank wird für
 * diese drei Tabellen gar nicht erst gefragt, es gibt also nichts, was
 * durchschlagen könnte.
 */
export const SPERREN_KATEGORIE = 'Sperren und Banns (Konto-Sperre auf Zeit, '
  + 'Haus-Bann, Kontakt-Sperre) — Zweck: Missbrauchsprävention. Frist: 6 Monate '
  + 'nach Wirkungsende. Ob es zu dir solche Einträge gibt, steht hier bewusst '
  + 'nicht: diese Zeile ist bei jedem Menschen wortgleich, ob gesperrt oder '
  + 'nicht. Eine Kontakt-Sperre ist die Entscheidung eines anderen Menschen — '
  + 'wer sie gesetzt hat, ist sein Datum, nicht deins, und „X hat dich '
  + 'gesperrt" wäre eine Einladung zur Vergeltung. Fragen dazu: '
  + 'support@aregoland.de.';

/** Kennungen sicher in eine IN-Liste geben (Zahl der Platzhalter == Zahl der Werte). */
function inListe(spalte, werte) {
  return `${spalte} IN (${werte.map(() => '?').join(', ')})`;
}

/**
 * JEDE Tabelle der Datenbank steht hier — auch die, die nichts beitragen. Genau
 * das ist der Sinn: `account-export-scope.smoke.mjs` vergleicht diese Liste gegen
 * `sqlite_master` und `PRAGMA table_info` und wird rot, sobald eine Tabelle oder
 * eine Spalte auftaucht, die hier fehlt. Wer eine Spalte hinzufügt, muss sie
 * einordnen — er kann sie nicht vergessen.
 *
 * Drei Sorten Eintrag:
 *   * `{ gruppe, spalten, weggelassen, wo }` — kommt in den Export.
 *   * `{ nur_kategorie }`                     — nur als Kategorie genannt (Sperren).
 *   * `{ nicht_im_export }`                   — mit Begründung ausgelassen.
 *
 * `spalten` + Schlüssel von `weggelassen` müssen zusammen GENAU die Spalten der
 * Tabelle ergeben. Der Smoke prüft das; deshalb steht auch jede weggelassene
 * Spalte mit ihrem Grund da statt einfach zu fehlen.
 */
export const EXPORT_TABELLEN = {
  // ── Konto und Geräte ────────────────────────────────────────────────────
  user_auth: {
    gruppe: 'konto',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'fsk_stufe', 'nickname_self_edit', 'letzter_heartbeat',
      'calls_enabled', 'max_call_participants', 'backup_s3_key', 'backup_updated_at',
      'accept_unknown_requests'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      guardian_1: 'Kennung eines anderen Menschen (dein Verwalter). Statt der Kennung steht die Zahl deiner Verwalter dabei.',
      guardian_2: 'Kennung eines anderen Menschen (dein Verwalter). Statt der Kennung steht die Zahl deiner Verwalter dabei.',
    },
    // Die Verwalter-Beziehung IST dein Datum — nur die Kennung des Verwalters ist
    // seins. Also fällt die Kennung weg und die Tatsache bleibt (Maßstab 2).
    nachbereiten: (zeilen, ctx, db) => zeilen.map((z) => {
      const r = db.exec(`SELECT guardian_1, guardian_2 FROM user_auth WHERE device_id = ?`, [z.device_id]);
      const [v1, v2] = (r.length && r[0].values.length) ? r[0].values[0] : [null, null];
      return { ...z, verwalter_anzahl: (v1 ? 1 : 0) + (v2 ? 1 : 0) };
    }),
  },
  eudi_identity_link: {
    gruppe: 'geraete',
    // Konto-weit: alle Geräte unter demselben Anker. Abgespaltene Geräte
    // (`is_separated = 1`) sind ein EIGENES Profil und gehören nicht in diese
    // Auskunft — ihre Daten sind die dieses anderen Profils.
    wo: (ctx) => ({ sql: `eudi_hash = ? AND is_separated = 0`, params: [ctx.anker] }),
    spalten: ['device_id', 'is_separated', 'device_name', 'created_at', 'last_seen_at',
      'attestation', 'key_material', 'attestation_verified', 'hardware_security_level',
      'cloud_device_mode', 'is_storage_device', 'eudi_verified'],
    weggelassen: { eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.' },
  },
  user_directory: {
    gruppe: 'verzeichnis',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'display_name', 'first_name', 'last_name', 'nickname',
      'updated_at', 'show_al_id'],
    weggelassen: {},
  },
  push_tokens: {
    gruppe: 'push',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'token', 'provider', 'updated_at', 'notify_messages',
      'notify_sounds', 'reveal'],
    weggelassen: {},
  },
  reminder_schedule: {
    gruppe: 'erinnerungen',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'reminder_id', 'fire_at'],
    weggelassen: {},
  },
  device_revocation: {
    gruppe: 'geraete_widerrufe',
    // Aussteller UND Ziel liegen immer unter demselben Anker — der Endpunkt
    // erzwingt das (`issuerEudi !== targetEudi` → 403). Beide Kennungen sind
    // also eigene Geräte, keine fremden.
    wo: (ctx) => ({
      sql: `(${inListe('target_device_id', ctx.geraete)} OR ${inListe('issuer_device_id', ctx.geraete)})`,
      params: [...ctx.geraete, ...ctx.geraete],
    }),
    spalten: ['target_device_id', 'issuer_device_id', 'action', 'issued_at', 'signature', 'created_at'],
    weggelassen: {},
  },

  // ── AL-ID ───────────────────────────────────────────────────────────────
  al_id_registry: {
    gruppe: 'al_id',
    // Haus-Nummern (`kind='space'`) stehen in derselben Tabelle, tragen dort aber
    // die Haus-ID in `device_id`. Die Geräte-Liste trifft sie darum nicht.
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'al_id', 'kind', 'seq', 'created_at', 'changed_at',
      'forced_word', 'forced_at', 'forced_kind'],
    weggelassen: {},
  },
  al_id_account_anchor: {
    gruppe: 'al_id_konto',
    wo: (ctx) => ({ sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['al_id', 'seq', 'created_at', 'changed_at', 'forced_word', 'forced_at', 'forced_kind'],
    weggelassen: { eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.' },
  },
  al_id_exemptions: {
    gruppe: 'al_id_freibrief',
    wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),
    spalten: ['al_id', 'note', 'created_at'],
    weggelassen: {},
  },
  al_id_vouchers: {
    gruppe: 'al_id_gutscheine',
    wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),
    spalten: ['code', 'al_id', 'created_at', 'redeemed_at'],
    weggelassen: {},
  },

  // ── Verwalter ───────────────────────────────────────────────────────────
  guardian_audit_log: {
    gruppe: 'verwalter_verlauf',
    wo: (ctx) => ({ sql: inListe('child_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['id', 'child_id', 'aktion', 'kategorie', 'zeitstempel'],
    weggelassen: {
      guardian_id: 'Kennung eines anderen Menschen (der handelnde Verwalter). Was getan wurde und wann, steht dabei.',
    },
  },

  // ── Häuser, die dieser Mensch gegründet hat ─────────────────────────────
  public_spaces: {
    gruppe: 'meine_haeuser',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'name', 'beschreibung', 'sprache', 'tags', 'mitgliederzahl',
      'gruender_id', 'erstellt_am', 'letzte_aktivitaet', 'oeffentlich', 'fsk',
      'fsk_levels', 'join_identity'],
    weggelassen: {
      caldav_token: 'Zugangs-Wert für den Kalender deines Hauses. Wer ihn hat, liest den Kalender — er gehört nicht in eine Datei, die durch fremde Hände geht. In der App kannst du ihn jederzeit neu erzeugen.',
    },
  },
  space_subscriptions: {
    gruppe: 'haus_abos',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'gruender_id', 'paid_until', 'auto_renew', 'pay_status',
      'created_at', 'updated_at', 'founder_gone_action'],
    weggelassen: {},
  },
  fsk_approved_spaces: {
    gruppe: 'haus_freigaben',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'fsk_stufe', 'fsk_stufen', 'code_erstellt_am', 'code_gueltig_bis',
      'code_eingeloest', 'letzter_heartbeat', 'gruender_id', 'revoked_at', 'revoked_reported_at'],
    weggelassen: {
      freischaltcode: 'Zugangs-Wert (Alt-Feld). Wer ihn hat, kann eine Freigabe einlösen.',
    },
  },
  space_founder_fsk: {
    gruppe: 'haus_gruendungsstufe',
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    spalten: ['space_id', 'fsk_stufen'],
    weggelassen: {},
  },
  space_url_requests: {
    gruppe: 'adress_antraege',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['id', 'space_id', 'gruender_id', 'slug_wish', 'impressum_name',
      'impressum_address', 'impressum_contact', 'anmerkung', 'disclaimer_accepted_at',
      'forgejo_issue_number', 'status', 'created_at', 'updated_at', 'rejection_reason',
      'address_removed_at'],
    weggelassen: {},
  },
  public_space_urls: {
    gruppe: 'adressen',
    // Zweite Kopie deiner Impressum-Angaben (Schnappschuss zur Freischaltung).
    // `granted_by` trägt konstant 'admin', ist also kein fremder Mensch.
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    spalten: ['slug', 'space_id', 'request_id', 'granted_at', 'granted_by',
      'impressum_name', 'impressum_address', 'impressum_contact'],
    weggelassen: {},
  },
  calendar_feed: {
    gruppe: 'haus_termine',
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    spalten: ['space_id', 'post_id', 'title', 'event_date', 'event_time', 'event_location',
      'updated_at', 'event_end_time', 'description', 'rrule', 'is_public'],
    weggelassen: {},
  },
  public_space_downloads: {
    gruppe: 'haus_dateien',
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    spalten: ['space_id', 'entry_id', 'title', 'description', 'version', 'file_name',
      'size_bytes', 'content_hash', 'public_url', 'seal_json', 'updated_at'],
    weggelassen: {},
  },
  invite_registry: {
    gruppe: 'einladungen',
    wo: (ctx) => ({ sql: inListe('founder_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['short_code', 'space_id', 'space_name', 'role', 'founder_id', 'founder_name',
      'created_at', 'last_heartbeat', 'expires_at', 'single_use', 'join_identity'],
    weggelassen: {
      sealed: 'Verschlüsselte Hülle — der Server kann sie nicht lesen, sie sagt dir also nichts, was nicht schon danebensteht.',
    },
  },

  // ── Was dieser Mensch bei ANDEREN angefragt hat ─────────────────────────
  join_requests: {
    gruppe: 'meine_beitritts_anfragen',
    // NUR die eigenen Anfragen (`user_id`). Anfragen AN meine Häuser sind das
    // Datum des Anfragenden, nicht meins (Maßstab 1).
    wo: (ctx) => ({ sql: inListe('user_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['id', 'user_id', 'user_name', 'space_id', 'status', 'erstellt_am'],
    weggelassen: {
      gruender_id: 'Kennung eines anderen Menschen (der Gründer des Hauses). Welches Haus du angefragt hast, steht dabei.',
      sealed: 'Verschlüsselte Hülle — der Server kann sie nicht lesen.',
    },
  },
  space_channel_acl: {
    gruppe: 'lesekreise',
    // Kein SQL-Filter möglich: die Leser stehen als JSON-Liste in einer Spalte.
    // Vorfilter per LIKE, danach echte Prüfung auf der geparsten Liste — ein
    // LIKE-Treffer allein wäre nur ein Textfund, kein Beweis.
    eigenerLauf: true,
    spalten: ['space_id', 'channel_id', 'version', 'updated_at'],
    weggelassen: {
      reader_ids: 'Liste ALLER Leser dieses Kanals — die Kennungen der anderen sind deren Datum. Dass DU lesen darfst, steht mit der Zeile selbst dabei.',
    },
  },

  // ── Haus-Knoten und Anhänge ─────────────────────────────────────────────
  space_nodes: {
    gruppe: 'haus_knoten',
    wo: (ctx) => ({
      sql: `(${inListe('claimed_by', ctx.geraete)} OR ${inListe('revoked_by', ctx.geraete)})`,
      params: [...ctx.geraete, ...ctx.geraete],
    }),
    spalten: ['id', 'space_id', 'public_key', 'label', 'scoped_rooms', 'status',
      'registered_at', 'last_seen_at', 'revoked_at'],
    weggelassen: {
      claimed_by: 'Kennung — kann ein anderer Mensch sein (nicht jeder Knoten deines Hauses gehört dir). Ob DU ihn beansprucht hast, steht als eigenes Feld dabei.',
      revoked_by: 'Kennung — kann ein anderer Mensch sein. Ob DU ihn zurückgezogen hast, steht als eigenes Feld dabei.',
    },
    nachbereiten: (zeilen, ctx, db) => zeilen.map((z) => {
      const r = db.exec(`SELECT claimed_by, revoked_by FROM space_nodes WHERE id = ?`, [z.id]);
      const [cb, rb] = (r.length && r[0].values.length) ? r[0].values[0] : [null, null];
      return {
        ...z,
        von_mir_beansprucht: ctx.geraete.includes(cb),
        von_mir_zurueckgezogen: ctx.geraete.includes(rb),
      };
    }),
  },
  space_node_pending_claims: {
    gruppe: 'haus_knoten_offen',
    wo: (ctx) => ({ sql: inListe('claimed_by', ctx.geraete), params: ctx.geraete }),
    spalten: ['public_key', 'proposed_label', 'announced_at', 'expires_at', 'claimed_at',
      'claimed_by', 'claimed_node_id'],
    weggelassen: {
      token: 'Zugangs-Wert. Wer ihn hat, kann den Knoten übernehmen.',
    },
  },
  room_task_attachment_owners: {
    gruppe: 'hochgeladene_anhaenge',
    wo: (ctx) => ({ sql: inListe('uploader_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['s3_key', 'uploader_id', 'created_at'],
    weggelassen: {},
  },

  // ── Nur als Kategorie: die Sperren (Aras 1142m) ──────────────────────────
  aregoland_soft_blocks: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },
  aregoland_space_bans: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },
  aregoland_contact_bans: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },

  // ── Nicht im Export, jeweils mit Grund ──────────────────────────────────
  al_id_counters: { nicht_im_export: 'Reiner Zählerstand, nennt keinen Menschen.' },
  al_id_sweep_state: { nicht_im_export: 'Merker über UNSERE Arbeit (welches Sperrlisten-Muster durchgelaufen ist), nicht über einen Menschen.' },
  space_al_id_assignments: { nicht_im_export: 'Vermerk über eine HAUS-Nummer (AL-H-…), ohne Haus- und ohne Personen-Bezug. Eine Personen-AL-ID steht dort nie.' },
  server_keys: { nicht_im_export: 'Schlüssel des Servers, kein Personen-Bezug.' },
  lifetime_counters: { nicht_im_export: 'Anonyme Summen für die öffentlichen Zahlen.' },
  stats_snapshot: { nicht_im_export: 'Anonyme Summen für die öffentlichen Zahlen.' },
  pairing_codes: { nicht_im_export: 'Kopplungs-Codes: keine Personen-Spalte, verschlüsselte Hülle, 5 Minuten Lebensdauer. Der Server kann sie keinem Menschen zuordnen.' },
  calendar_subscriptions: { nicht_im_export: 'Kalender-Abos sind absichtlich anonym — die Zeile trägt nur einen Zugangs-Wert und die Haus-ID, keinen Menschen. Wer abonniert hat, wissen wir nicht.' },
  support_reply_tokens: { nicht_im_export: 'Ein Prüfwert je Support-Anliegen (Ticket-Nummer + Hash). Keine Personen-Spalte — wir können die Zeile keinem Konto zuordnen.' },
  deleted_device_ids: { nicht_im_export: 'Grabstein einer gelöschten Geräte-ID. Was die ID einem Konto zuordnen würde (die Zeile in eudi_identity_link), ist bei der Löschung gerade mitgegangen — der Server kann den Grabstein also keinem lebenden Konto mehr zuordnen.' },
  deleted_eudi_traces: { nicht_im_export: 'Spur eines GELÖSCHTEN Kontos. Existiert das Konto noch, gibt es die Zeile nicht; existiert die Zeile, gibt es kein Konto, das exportieren könnte.' },
  space_founder_deleted: { nicht_im_export: 'Erben-Übergabe nach einer KONTO-LÖSCHUNG. Die Zeile entsteht erst, wenn das Gründer-Konto weg ist — es kann dann nichts mehr exportieren.' },
};

/** Alle Tabellen, die eine echte Zeilen-Ausgabe haben (der Rest ist Kategorie/Grund). */
export function exportierendeTabellen() {
  return Object.entries(EXPORT_TABELLEN).filter(([, e]) => Array.isArray(e?.spalten));
}

/**
 * Der Kontext einer Auskunft: WELCHE Kennungen gehören zu diesem Menschen?
 * Reihenfolge ist Absicht — Geräte zuerst, daraus die AL-IDs, daraus die Häuser.
 */
export function sammleKontoKontext(db, deviceId) {
  const geraete = new Set([deviceId]);
  const anker = (() => {
    const r = db.exec(`SELECT eudi_hash FROM eudi_identity_link WHERE device_id = ? AND is_separated = 0 LIMIT 1`, [deviceId]);
    return (r.length && r[0].values.length) ? r[0].values[0][0] : null;
  })();
  if (anker) {
    // Speicher-Geräte (Nest) zählen hier MIT — sie sind Geräte dieses Menschen.
    // (`getLinkedDeviceIds` schließt sie aus, weil es die interaktiven Geräte für
    // Anrufe/Pushes meint; für eine Auskunft wäre dieser Ausschluss falsch.)
    const r = db.exec(`SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 0`, [anker]);
    if (r.length) for (const [id] of r[0].values) geraete.add(id);
  }
  const geraeteListe = [...geraete];

  const alIds = new Set();
  const rAl = db.exec(`SELECT al_id FROM al_id_registry WHERE ${inListe('device_id', geraeteListe)}`, geraeteListe);
  if (rAl.length) for (const [a] of rAl[0].values) { if (a) alIds.add(a); }
  if (anker) {
    const rAnker = db.exec(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`, [anker]);
    if (rAnker.length) for (const [a] of rAnker[0].values) { if (a) alIds.add(a); }
  }

  const haeuser = new Set();
  for (const sql of [
    `SELECT space_id FROM public_spaces WHERE ${inListe('gruender_id', geraeteListe)}`,
    `SELECT space_id FROM space_subscriptions WHERE ${inListe('gruender_id', geraeteListe)}`,
  ]) {
    const r = db.exec(sql, geraeteListe);
    if (r.length) for (const [s] of r[0].values) { if (s) haeuser.add(s); }
  }

  return {
    geraete: geraeteListe,
    anker,
    alIds: [...alIds],
    haeuser: [...haeuser],
  };
}

/** Eine Tabelle abfragen — ausschließlich über die benannten Spalten. */
function holeZeilen(db, tabelle, eintrag, ctx) {
  if (eintrag.eigenerLauf) return holeLesekreise(db, eintrag, ctx);
  const { sql, params } = eintrag.wo(ctx);
  if (!params.length) return [];
  const r = db.exec(`SELECT ${eintrag.spalten.join(', ')} FROM ${tabelle} WHERE ${sql}`, params);
  if (!r.length) return [];
  const cols = r[0].columns;
  let zeilen = r[0].values.map((row) => {
    const o = {};
    for (let i = 0; i < cols.length; i++) o[cols[i]] = row[i];
    // Zweiter Boden: der Anker steht in keiner der benannten Spalten, aber wenn
    // je eine Anker-Spalte hinzukommt und jemand sie einordnet, ohne zu merken,
    // was sie trägt, ersetzt der Riegel den Wert trotzdem durch die Kategorie.
    return describeAnchorColumns(o, EUDI_KATEGORIE);
  });
  if (typeof eintrag.nachbereiten === 'function') zeilen = eintrag.nachbereiten(zeilen, ctx, db);
  return zeilen;
}

/**
 * Lesekreise: `reader_ids` ist eine JSON-Liste in einer Spalte, dafür gibt es
 * keinen SQL-Filter. LIKE als billigen Vorfilter, dann die Liste wirklich parsen
 * — sonst zählte ein Textfund irgendwo in der Zeile als Treffer.
 */
function holeLesekreise(db, eintrag, ctx) {
  const treffer = [];
  for (const id of ctx.geraete) {
    const r = db.exec(
      `SELECT ${eintrag.spalten.join(', ')}, reader_ids FROM space_channel_acl WHERE reader_ids LIKE ?`,
      [`%${id}%`]
    );
    if (!r.length) continue;
    const cols = r[0].columns;
    for (const row of r[0].values) {
      const o = {};
      for (let i = 0; i < cols.length; i++) o[cols[i]] = row[i];
      let leser = [];
      try { leser = JSON.parse(o.reader_ids || '[]'); } catch { leser = []; }
      if (!Array.isArray(leser) || !leser.includes(id)) continue;
      delete o.reader_ids;
      if (!treffer.some((t) => t.space_id === o.space_id && t.channel_id === o.channel_id)) treffer.push(o);
    }
  }
  return treffer;
}

/**
 * Die Auskunft. `kategorien` trägt die Zeilen je Gruppe, `hinweise` die Sachen,
 * die als Kategorie statt als Wert dastehen.
 */
export function buildAccountExport(db, deviceId) {
  const ctx = sammleKontoKontext(db, deviceId);
  const daten = {};
  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    daten[eintrag.gruppe] = holeZeilen(db, tabelle, eintrag, ctx);
  }
  return {
    device_id: deviceId,
    export_zeitstempel: new Date().toISOString(),
    // Konto-weit: die Auskunft folgt dem Menschen, nicht dem Gerät, an dem er
    // gerade sitzt. Die Liste macht das nachprüfbar.
    konto_geraete: ctx.geraete,
    eudi_anker: EUDI_KATEGORIE,
    sperren: SPERREN_KATEGORIE,
    daten,
  };
}
