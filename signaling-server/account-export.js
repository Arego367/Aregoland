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
 * auch nicht hinaus — und der Server startet nicht, sobald eine Tabelle oder
 * Spalte auftaucht, die niemand entschieden hat (`einordnungsLuecken`, 2458).
 * Nicht verboten, sondern unmöglich gemacht (S12).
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
 *     Dasselbe gilt für alles, was AUS dem EUDI gerechnet ist: der
 *     `proof_fingerprint` in `device_suspension` bleibt aus demselben Grund
 *     draußen (Begründung dort).
 *   * Die Sperren — siehe SPERREN_KATEGORIE unten.
 *
 * Die Art.-15-Abs.-1-Struktur der Ausgabedatei (Zwecke, Empfänger, Fristen,
 * Rechte …) baut 1142o. Hier stehen nur die Daten.
 */

import { describeAnchorColumns } from './eudi-guard.js';

/**
 * Der EUDI-Anker als Kategorie statt als Wert.
 *
 * Die FRIST steht hier bewusst nicht als Zahl (1142o): sie lebt in der
 * Aufbewahrungs-Tabelle (`Doku/Aregoland.md`, öffentlich in
 * `public/konto-loeschen.html`) und wird von `runRetentionSweep1018` durchgesetzt.
 * Eine zweite Fassung im Export-Text liefe irgendwann auseinander, und ein
 * Export, der eine andere Frist zusagt als der Server einhält, ist ein
 * R6-Verstoß. Der Text verweist darum auf `auskunft.speicherdauer`, und das
 * verweist auf die eine Quelle.
 */
export const EUDI_KATEGORIE = 'EUDI-Anker vorhanden (Wert nicht im Export) — '
  + 'Zweck: er hält deine Geräte und Profile als EIN Konto zusammen und '
  + 'trägt deine Altersstufe. Er bleibt, solange dein Konto besteht; löschst '
  + 'du es, bleibt noch eine Weile eine Spur davon übrig, damit du dein Konto '
  + 'wiederbeleben kannst — meldest du denselben Anker vorher neu an, fällt sie '
  + 'sofort. Wie lange genau, steht bei den Fristen (siehe `auskunft.speicherdauer`). '
  + 'Den Wert selbst hat nur dein Gerät.';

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
  + 'Haus-Bann, Kontakt-Sperre) — Zweck: Missbrauchsprävention. Wie lange sie '
  + 'stehen bleiben, steht bei den Fristen (siehe `auskunft.speicherdauer`). '
  + 'Ob es zu dir solche Einträge gibt, steht hier bewusst '
  + 'nicht: diese Zeile ist bei jedem Menschen wortgleich, ob gesperrt oder '
  + 'nicht. Eine Kontakt-Sperre ist die Entscheidung eines anderen Menschen — '
  + 'wer sie gesetzt hat, ist sein Datum, nicht deins, und „X hat dich '
  + 'gesperrt" wäre eine Einladung zur Vergeltung. Fragen dazu: '
  + 'support@aregoland.de.';

/** Kennungen sicher in eine IN-Liste geben (Zahl der Platzhalter == Zahl der Werte). */
function inListe(spalte, werte) {
  return `${spalte} IN (${werte.map(() => '?').join(', ')})`;
}

/** 7240: the rows of a person among the wishes for Aregoland, through their devices. */
const wunschPerson = (ctx) => ({ sql: `person IN (SELECT person FROM public_wish_people WHERE ${inListe('device_id', ctx.geraete)})`, params: ctx.geraete });
const WUNSCH_PERSON = 'Die Zufalls-Kennung, unter der wir deine Beiträge bei den Wünschen zusammenhalten. Sie steht nirgends sonst und verlässt unseren Server nie.';

/**
 * JEDE Tabelle der Datenbank steht hier — auch die, die nichts beitragen. Genau
 * das ist der Sinn: der Server hält beim Start diese Liste gegen `sqlite_master`
 * und `PRAGMA table_info` (`einordnungsLuecken`) und startet nicht, sobald eine
 * Tabelle oder eine Spalte auftaucht, die hier fehlt. Wer eine Spalte
 * hinzufügt, muss sie einordnen — er kann sie nicht vergessen.
 *
 * Drei Sorten Eintrag:
 *   * `{ gruppe, spalten, weggelassen, wo }` — kommt in den Export.
 *   * `{ nur_kategorie }`                     — nur als Kategorie genannt (Sperren).
 *   * `{ nicht_im_export }`                   — mit Begründung ausgelassen.
 *
 * `spalten` + Schlüssel von `weggelassen` müssen zusammen GENAU die Spalten der
 * Tabelle ergeben. Der Smoke prüft das; deshalb steht auch jede weggelassene
 * Spalte mit ihrem Grund da statt einfach zu fehlen.
 *
 * 6785: a new or changed `beschreibung` goes into all 27 tables of
 * `src/app/lib/gdpr-export-words/` in the same go (`group_<gruppe>`, German word
 * for word as here): the app finds the translation by this sentence. Without it
 * people read German, and the scenario `connection.export-words` is red.
 */
export const EXPORT_TABELLEN = {
  // ── Konto und Geräte ────────────────────────────────────────────────────
  user_auth: {
    gruppe: 'konto',
    beschreibung: 'Dein Konto je Gerät: Altersstufe, das von der EU-Wallet bestätigte Alter, letzter Kontakt, Konto-Schalter (Spitzname, unbekannte Anfragen), Ort deiner Sicherung.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'fsk_stufe', 'nickname_self_edit', 'letzter_heartbeat',
      'max_call_participants', 'backup_s3_key', 'backup_updated_at',
      'accept_unknown_requests',
      // 2943bv: whether the request switch was set by the person himself (1 = yes).
      'accept_unknown_chosen',
      // 6660w: the switch for requests by recommendation or link, whether it was
      // set by the person, and the own choices for single houses.
      'accept_link_requests', 'accept_link_chosen', 'request_houses',
      // 6660az: when an app that knows both switches last told the server.
      'request_state_at',
      // 2912v: whether the age stage was set by the person himself (1 = yes).
      'fsk_self_chosen',
      // 3304i: the age the EU wallet confirmed (0 = none; 12/14/16/18/21).
      'age_proven'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      guardian_1: 'Kennung eines anderen Menschen (dein Verwalter). Statt der Kennung steht die Zahl deiner Verwalter dabei.',
      guardian_2: 'Kennung eines anderen Menschen (dein Verwalter). Statt der Kennung steht die Zahl deiner Verwalter dabei.',
      link_request_cutoff: 'Technischer Sperr-Zeitpunkt: ab wann eine alte Bitte um eine Verwalter-Verknüpfung nicht mehr gilt. Er verfällt nach 24 Stunden von selbst. Dass eine Verwalter-Verknüpfung gelöst wurde, steht mit Art und Datum im Verwalter-Verlauf.',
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
    beschreibung: 'Deine Geräte an diesem Konto: wann angelegt, letzter Kontakt, Geräte-Nachweis und ob es ein Speicher-Gerät ist.',
    // Konto-weit: alle Geräte unter demselben Anker. Abgespaltene Geräte
    // (`is_separated = 1`) sind ein EIGENES Profil und gehören nicht in diese
    // Auskunft — ihre Daten sind die dieses anderen Profils. 3301 (F2): fragt
    // ein Gerät eines Profils, sind es die Geräte SEINES Profils.
    wo: (ctx) => (ctx.profil
      ? { sql: `eudi_hash = ? AND is_separated = 1 AND COALESCE(profile_root, device_id) = ?`, params: [ctx.profil.anker, ctx.profil.root] }
      : { sql: `eudi_hash = ? AND is_separated = 0`, params: [ctx.anker] }),
    spalten: ['device_id', 'is_separated', 'created_at', 'last_seen_at',
      'attestation', 'key_material', 'attestation_verified', 'hardware_security_level',
      'cloud_device_mode', 'is_storage_device', 'eudi_verified', 'profile_root', 'carrier_device_id'],
    weggelassen: { eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.' },
  },
  // 597am: browser extensions as read-only vault devices of the account.
  vault_device: {
    gruppe: 'tresor_geraete',
    beschreibung: 'Deine Browser-Erweiterungen, die deinen Tresor lesen dürfen: Name, wann angelegt, letzter Kontakt und welches deiner Geräte sie hinzugefügt hat.',
    // Only the main account's: a split-off profile has no vault devices of its own.
    wo: (ctx) => (ctx.profil ? { sql: `1 = 0`, params: [] } : { sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['device_id', 'device_name', 'added_by', 'created_at', 'last_seen_at'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      public_key_jwk: 'Öffentlicher Schlüssel der Erweiterung — technisch, er sagt nichts über dich; die Kennung daneben ist aus ihm berechnet.',
    },
  },
  push_tokens: {
    gruppe: 'push',
    beschreibung: 'Deine Push-Anmeldung, damit dich Nachrichten und Anrufe auch bei geschlossener App erreichen.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'token', 'provider', 'updated_at'],
    weggelassen: {
      // 3407: the install's wake key (wake-seal.js).
      wake_key: 'Geheimer Schlüssel deines Geräts, unter dem nur die Art eines Weckrufs versiegelt wird — er sagt nichts über dich, und in einer Export-Datei läge er offen.',
    },
  },
  reminder_schedule: {
    gruppe: 'erinnerungen',
    beschreibung: 'Weckzeiten deiner Erinnerungen — nur der Zeitpunkt, nie der Inhalt.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'reminder_id', 'fire_at', 'attempts'],
    weggelassen: {},
  },
  reminder_sync_state: {
    // Eigene Gruppe: `buildAccountExport` SETZT `daten[gruppe]` — unter
    // `erinnerungen` überschriebe diese Tabelle die Weckzeiten.
    gruppe: 'erinnerungen_abgleich',
    beschreibung: 'Zeitpunkt, zu dem dein Gerät zuletzt seine Weckzeiten abgeglichen hat.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'last_ts'],
    weggelassen: {},
  },
  device_revocation: {
    gruppe: 'geraete_widerrufe',
    beschreibung: 'Von dir zurückgezogene eigene Geräte (verloren oder ausgetauscht), signiert.',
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
  device_suspension: {
    gruppe: 'geraete_stilllegungen',
    beschreibung: 'Von dir aus der Ferne stillgelegte eigene Geräte: welches Gerät du '
      + 'stillgelegt hast, von welchem aus und wann, signiert.',
    // Wie beim Widerruf darüber: Aussteller UND Ziel liegen zwingend unter
    // demselben Anker (`/identity/suspend` → 403 `not_same_account`). Es ist
    // also deine eigene Entscheidung über dein eigenes Gerät — KEINE Sperre im
    // Sinne von SPERREN_KATEGORIE (die meint die Entscheidung eines ANDEREN
    // Menschen über dich).
    wo: (ctx) => ({
      sql: `(${inListe('target_device_id', ctx.geraete)} OR ${inListe('issuer_device_id', ctx.geraete)})`,
      params: [...ctx.geraete, ...ctx.geraete],
    }),
    spalten: ['target_device_id', 'issuer_device_id', 'action', 'issued_at', 'signature', 'created_at', 'proof_v'],
    weggelassen: {
      // Derselbe Maßstab wie beim Anker: der Wert bleibt draußen, die Sache
      // steht in der `beschreibung`. Der Fingerabdruck ist aus dem EUDI-NACHWEIS
      // gerechnet — dem Geheimnis, mit dem ein Mensch sein Konto und seinen
      // Nest-Tresor wieder aufmacht. Er ist ein reines SHA-256 ohne Streckung
      // (`eudiProofFingerprint`), anders als die Wiederherstellungs-Kette, die
      // bewusst durch PBKDF2 geht, „damit die Kette auch dann trägt, wenn ein
      // Nachweis mal WENIGER Zufall hat". In einer Datei, die durch fremde Hände
      // geht, wäre er also genau das: eine billige Probier-Auskunft auf den
      // Nachweis — heute harmlos (120 Bit Zufall), ab der Wallet-Quelle nicht
      // mehr. Zudem ist er über alle Profile eines Menschen derselbe Wert und
      // damit ein Wiedererkennungs-Merkmal wie der Anker. Art. 15 ist gedeckt:
      // die Kategorie und die Stilllegung selbst stehen hier, und den Nachweis
      // hat sein Gerät ohnehin.
      proof_fingerprint: 'Aus deinem EUDI-Nachweis gerechnet — derselbe Maßstab wie beim EUDI-Anker: kein Wert im Export. Er sperrt dein Gerät wieder auf; den Nachweis selbst hast du.',
    },
  },
  child_device_holds: {
    gruppe: 'geraete_wartend',
    beschreibung: 'Geräte, die auf das Ja deines Verwalters warten, bevor sie zu deinem Konto gehören: Gerätename, wann gefragt, ob und wann ein Verwalter Ja gesagt hat.',
    // Account-wide via the anchor: the waiting device is not linked yet, so its
    // id is not in `ctx.geraete`.
    wo: (ctx) => ({ sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['device_id', 'device_name', 'requested_at', 'approved_at'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      requested_by: 'Kann die Kennung eines anderen Menschen sein (dein Verwalter, wenn er das Gerät angefragt hat). Wann gefragt wurde, steht dabei.',
      approved_by: 'Kennung eines anderen Menschen (dein Verwalter). Ob und wann Ja gesagt wurde, steht dabei.',
    },
  },
  // 2941e: Vermerk „dieses Gerät wurde aus dem Konto entfernt und hängt sich
  // nicht von selbst wieder an". Kontoweit über den Anker: das entfernte Gerät
  // hängt nicht mehr darunter, seine Kennung steht also nicht in `ctx.geraete`.
  eudi_link_removed: {
    gruppe: 'geraete_entfernt',
    beschreibung: 'Geräte, die aus deinem Konto entfernt wurden und sich darum nicht von selbst wieder anhängen können: Geräte-Kennung und wann.',
    wo: (ctx) => ({ sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['device_id', 'removed_at'],
    weggelassen: { eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.' },
  },
  // 3510bg/3510cl: a removed device that still founds a house keeps that house
  // with this account. Account-wide via the anchor, like the removal note
  // above: the removed device no longer stands under it.
  founder_account_carry: {
    gruppe: 'geraete_entfernt_haeuser',
    beschreibung: 'Aus deinem Konto entfernte Geräte, die noch ein Haus gegründet haben — das Haus bleibt bei deinem Konto: Geräte-Kennung und seit wann. Der Vermerk fällt, sobald das Gerät kein Haus mehr gegründet hat.',
    wo: (ctx) => ({ sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['device_id', 'since'],
    weggelassen: { eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.' },
  },

  // ── AL-ID ───────────────────────────────────────────────────────────────
  al_id_registry: {
    gruppe: 'al_id',
    beschreibung: 'Deine AL-ID je Gerät samt Vergabe- und Wunsch-Verlauf.',
    // Haus-Nummern (`kind='space'`) stehen in derselben Tabelle, tragen dort aber
    // die Haus-ID in `device_id`. Die Geräte-Liste trifft sie darum nicht.
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'al_id', 'kind', 'seq', 'created_at', 'changed_at',
      'forced_word', 'forced_at', 'forced_kind', 'left_account_at'],
    weggelassen: {},
  },
  al_id_account_anchor: {
    gruppe: 'al_id_konto',
    beschreibung: 'Die AL-ID deines Kontos (gilt über alle Geräte).',
    wo: (ctx) => ({ sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['al_id', 'seq', 'created_at', 'changed_at', 'forced_word', 'forced_at', 'forced_kind'],
    weggelassen: { eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.' },
  },
  // 3301 (F2): the AL-ID of a profile, asked from a device of that profile.
  al_id_profile_anchor: {
    gruppe: 'al_id_profil',
    beschreibung: 'Die AL-ID dieses Profils (gilt über alle Geräte des Profils).',
    wo: (ctx) => ({ sql: `profile_root = ?`, params: ctx.profil ? [ctx.profil.root] : [] }),
    spalten: ['profile_root', 'al_id', 'seq', 'created_at', 'changed_at', 'forced_word', 'forced_at', 'forced_kind'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      recovery_jwk: 'Öffentlicher Wiederherstellungs-Schlüssel des Profils (3301) — ein technischer Prüfwert, sagt nichts über den Menschen.',
    },
  },
  // 5713: which of your devices holds an account recovery key, and since when.
  account_recovery_keys: {
    gruppe: 'account_recovery_keys',
    beschreibung: 'Welche deiner Geräte einen Konto-Rettungsschlüssel gemeldet haben und seit wann (der Rückweg über dein Nest).',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id', 'set_at'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      recovery_jwk: 'Öffentlicher Konto-Rettungsschlüssel (5713) — ein technischer Prüfwert, sagt nichts über den Menschen.',
    },
  },
  // 5356aw: the sealed recovery copies of the account (one per profile).
  account_recovery_copy: {
    gruppe: 'account_recovery_copy',
    beschreibung: 'Die versiegelte Kopie deiner Konto-Rettung: wann deine Geräte sie zuletzt hinterlegt haben. '
      + 'Ihren Inhalt können nur deine 7 Wörter oder dein QR-Code öffnen, wir nicht.',
    wo: (ctx) => (ctx.profil ? { sql: `1 = 0`, params: [] } : { sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['tag', 'set_at'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      blob: 'Die versiegelte Kopie selbst (5356aw) — für uns nicht lesbar; geöffnet wird sie nur mit deinem Rettungsschlüssel auf einem neuen Gerät.',
      kdf: 'Die Streck-Einstellungen deines Rettungsschlüssels (5356bf: Verfahren, Speicher, Runden, Salz) — ein technischer Wert ohne Bezug zu dir.',
    },
  },
  // 5356bu: copies removed by the person („Rettung entfernen").
  account_recovery_copy_off: {
    gruppe: 'account_recovery_copy_off',
    beschreibung: 'Wann du die Kopie deiner Konto-Rettung entfernt hast. Solange das steht, nehmen wir keine neue an, '
      + 'bis du „Rettung hinterlegen“ tippst.',
    wo: (ctx) => (ctx.profil ? { sql: `1 = 0`, params: [] } : { sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['tag', 'set_at'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
    },
  },
  // 5356bf: requests for the copy within the last 30 days.
  account_recovery_copy_request: {
    gruppe: 'account_recovery_copy_request',
    beschreibung: 'Anfragen nach der Kopie deiner Konto-Rettung aus den letzten 30 Tagen: wann gefragt, '
      + 'ab wann sie herausgegangen wäre, und ob eines deiner Geräte „Nein“ gesagt hat.',
    wo: (ctx) => (ctx.profil ? { sql: `1 = 0`, params: [] } : { sql: `eudi_hash = ?`, params: [ctx.anker] }),
    spalten: ['requested_at', 'release_at', 'cancelled_at', 'cancelled_by'],
    weggelassen: {
      eudi_hash: 'EUDI-Anker — Kategorie statt Wert, siehe EUDI_KATEGORIE.',
      request_id: 'Zufällige Nummer der Anfrage — ein technischer Schlüssel ohne Bezug zu dir.',
      requester_device_id: 'Kennung des anfragenden Geräts — es gehört (noch) nicht zu deinem Konto und kann jemand anderes sein.',
      requester_jwk: 'Öffentlicher Schlüssel des anfragenden Geräts — ein technischer Prüfwert.',
      cancel_signature: 'Unterschrift deines Geräts unter dem „Nein“ — ein technischer Prüfwert.',
    },
  },
  // 2729x — the support window's tickets: which ticket is yours and the reply
  // waiting for you. Your own text is not here (it lies in the private support
  // repo, without your AL-ID); what the server holds about you is this row.
  // 2912ab: chosen by the sending DEVICE, not by the AL-ID — an AL-ID can be
  // freed and go to someone else, whose export must not carry these rows.
  support_tickets: {
    gruppe: 'support_tickets',
    beschreibung: 'Deine Support-Anliegen: Ticket-Nummer, wann gestellt, und die Antwort, solange sie auf dich wartet.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['ticket', 'al_id', 'device_id', 'created_at', 'attachments_missing', 'reply_text', 'reply_video', 'reply_section', 'answered_at', 'acked_at', 'issue', 'revived', 'followup_req', 'kind', 'reply_by', 'closed_at'],
    weggelassen: {},
  },
  // 3375bk — the proofs of the reports you keep: fingerprint, AL-ID, when. No content.
  report_proofs: {
    gruppe: 'report_proofs',
    beschreibung: 'Bestätigungen für Meldungen, die du auf deinem Gerät gespeichert hast: ein Prüfwert, deine AL-ID und wann. Kein Inhalt der Meldung.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['fingerprint', 'al_id', 'device_id', 'confirmed_at'],
    weggelassen: {},
  },
  // 7240 — the wishes for Aregoland. A person is a random AL-ID of their own
  // there (`public_wish_people`); every other table is read through it.
  public_wish_people: {
    gruppe: 'wuensche_zuordnung',
    beschreibung: 'Bei den Wünschen an Aregoland: dass dieses Gerät dort zu dir gehört. Die Zuordnung ist nur bei uns gespeichert; niemand sieht dort, wer etwas geschrieben oder gestimmt hat.',
    wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['device_id'],
    weggelassen: { person: WUNSCH_PERSON },
  },
  public_wishes: {
    gruppe: 'wuensche',
    beschreibung: 'Deine Wünsche an Aregoland: Titel, Beschreibung, Stand, unsere Antwort, wann geschrieben und wann öffentlich geworden (leer: noch nicht).',
    wo: wunschPerson,
    spalten: ['id', 'nr', 'kind', 'title', 'text', 'state', 'answer', 'created_at', 'released_at'],
    weggelassen: {
      person: WUNSCH_PERSON,
      shown: 'Ob unsere Entwürfe zu dem Wunsch öffentlich sind — keine Angabe über dich; du siehst sie in der App am Wunsch.',
      built: 'Welchen unserer Entwürfe wir bauen — keine Angabe über dich; du siehst es in der App am Wunsch.',
    },
  },
  public_wish_notes: {
    gruppe: 'wuensche_beitraege',
    beschreibung: 'Deine Unterpunkte, Kommentare und Antworten bei den Wünschen an Aregoland, und wann du sie geschrieben hast.',
    wo: wunschPerson,
    spalten: ['id', 'wish', 'kind', 'parent', 'text', 'created_at'],
    weggelassen: { person: WUNSCH_PERSON },
  },
  public_wish_votes: {
    gruppe: 'wuensche_stimmen',
    beschreibung: 'Deine Stimmen bei den Wünschen an Aregoland und welchen Entwurf du ausgesucht hast.',
    wo: wunschPerson,
    spalten: ['item', 'vote'],
    weggelassen: { person: WUNSCH_PERSON },
  },
  public_wish_pictures: {
    gruppe: 'wuensche_bilder',
    beschreibung: 'Die Bilder an deinen Wünschen an Aregoland.',
    wo: (ctx) => ({ sql: `wish IN (SELECT id FROM public_wishes WHERE ${wunschPerson(ctx).sql}) AND design = 0`, params: ctx.geraete }),
    spalten: ['id', 'wish', 'pos', 'name', 'mime'],
    weggelassen: { design: 'Nur ein Merker, dass ein Bild ein Entwurf von uns ist; hier stehen nur deine Bilder.', bytes: 'Das Bild selbst — du siehst es in der App an deinem Wunsch.' },
  },
  public_wish_bells: {
    gruppe: 'wuensche_benachrichtigungen',
    beschreibung: 'Bei welchen Wünschen an Aregoland du Bescheid bekommst (1) und bei welchen du es ausgeschaltet hast (0).',
    wo: wunschPerson,
    spalten: ['wish', 'bell'],
    weggelassen: { person: WUNSCH_PERSON },
  },
  public_wish_news: {
    gruppe: 'wuensche_neues',
    beschreibung: 'Neues bei den Wünschen an Aregoland, das du noch nicht geöffnet hast: an welchem Wunsch, was es ist und seit wann. Höchstens 90 Tage.',
    wo: wunschPerson,
    spalten: ['id', 'wish', 'kind', 'note', 'at', 'told'],
    weggelassen: { person: WUNSCH_PERSON },
  },
  public_wish_reports: {
    gruppe: 'wuensche_meldungen',
    beschreibung: 'Was du bei den Wünschen an Aregoland gemeldet hast, warum und wann — damit dieselbe Meldung nicht zweimal ankommt.',
    wo: wunschPerson,
    spalten: ['item', 'offence', 'at'],
    weggelassen: { person: WUNSCH_PERSON },
  },
  public_wish_settings: { nicht_im_export: 'Ob die Wünsche an Aregoland geöffnet sind und welche Nummer zuletzt vergeben wurde — hier steht nichts über einen Menschen (7240).' },
  word_list: { nicht_im_export: 'Wörter, die bei uns nicht geschrieben werden, mit Grund, Sprache und Bedeutung. Wer ein Wort vorgeschlagen hat, wird nicht gespeichert — hier steht nichts über einen Menschen (7240).' },
  // 3400 — a copy of a report saved WITHOUT an account: only its fingerprint and the time.
  evidence_stamps: { nicht_im_export: 'Prüfwerte von Meldungen, die jemand ohne Konto als Datei gespeichert hat, mit der Zeit — ohne jede Kennung und ohne Inhalt; hier steht nichts über einen Menschen (3400).' },
  // 2729aa — per day the number of tickets and the most from one person, without any identity.
  testgeraete_vorrang: { nicht_im_export: 'Welche Karten-Abschnitte zuletzt geändert wurden und wann — damit unsere Testgeräte sie zuerst prüfen; ohne jede Kennung, hier steht nichts über einen Menschen (3550).' },
  bedienung_feedback: { nicht_im_export: 'Zahlen je Tag, Kapitel, Suchwort und Ja/Nein auf „Hast du gefunden, was du suchst?“ ohne jede Kennung — hier steht nichts über einen Menschen (3295o).' },
  // 3480 — „Schreib uns“ without the app: a sealed envelope we cannot open, and blocks — neither hangs on an account.
  support_outside_inbox: { nicht_im_export: 'Versiegelte Nachrichten von Menschen ohne Konto an unseren Support (aregoland.eu/support), bis unser Support sie abholt — wir können sie hier nicht lesen, und sie hängen an keinem Konto (3480).' },
  support_day_counts: { nicht_im_export: 'Zahlen je Tag (Anliegen, Höchstzahl einer Person) ohne jede Kennung — hier steht nichts über einen Menschen.' },
  // 3461d/f: the test devices' roles and their scenario results — dev only.
  testgeraete_auftrag: { nicht_im_export: 'Nur auf dev (Testumgebung): welches Szenario eine Testrolle gerade auf Auftrag des Testers fährt, und seit wann; ohne jede Kennung eines Menschen, auf live bleibt die Tabelle leer (3964).' },
  testgeraete_rollen: { nicht_im_export: 'Nur auf dev (Testumgebung): welche Testrolle welches Testkonto hält, mit dem Gerätenamen. Auf live bleibt die Tabelle leer, ihre Wege antworten dort 404 (3461d).' },
  testgeraete_profile: { nicht_im_export: 'Nur auf dev (Testumgebung): gespeicherte Testprofile je Testrolle (eine Kopie der eigenen Daten eines Testkontos). Auf live bleibt die Tabelle leer; nur das Konto, das sie gespeichert hat, sieht sie, und mit diesem Konto oder der Freigabe seiner Rolle gehen sie (3461ck, 3497).' },
  testgeraete_reihen: { nicht_im_export: 'Nur auf dev (Testumgebung): je Testrolle die Reihenfolge, in der ihr Testgerät seine Szenarien als Nächstes läuft (Szenario-Namen, Zeiten, Karten-Abschnitte), ohne Konto-Kennung. Auf live bleibt die Tabelle leer (3815).' },
  testgeraete_widerruf: { nicht_im_export: 'Nur auf dev (Testumgebung): wann ein Gerät eines Testkontos mit Testrolle von einem anderen Gerät abgemeldet wurde, mit den Geräte-Kennungen der Testgeräte und ihren Rollen, 30 Tage lang. Nichts über einen Menschen; auf live bleibt die Tabelle leer (6253).' },
  testgeraete_diagnosen: { nicht_im_export: 'Nur auf dev (Testumgebung): die Diagnose-Berichte, die Testgeräte über Hilfe → Diagnose gesendet haben (technische Schritte, Kennungen gekürzt, kein Inhalt), damit das KZ sie lesen kann; höchstens zwei Tage und 60 Berichte. Auf live bleibt die Tabelle leer, dort gehen Berichte an den Support (6387).' },
  testgeraete_ergebnisse: { nicht_im_export: 'Nur auf dev (Testumgebung): Ergebnisse der Testszenarien je Testrolle (Szenario, ging/ging nicht, Fehlertext, Version) ohne Konto-Kennung. Auf live bleibt die Tabelle leer (3461f).' },
  // 3471k — the session tokens themselves, by hash (they outlive a signaling restart).
  session_tokens: { nicht_im_export: 'Anmelde-Schlüssel deiner Geräte, nur als Prüfwert (SHA-256) mit Geräte-Kennung und Ablauf: höchstens 12 Stunden, beim Abmelden oder Löschen eines Geräts sofort weg. Der Prüfwert öffnet nichts, und zum Zeitpunkt eines Exports sagt eine solche Zeile nichts über dich, was der Export nicht schon nennt (3471k).' },
  haus_relay_day_counts: { nicht_im_export: 'Zahlen je Tag und Art des Haus-Verkehrs (Rahmen, Bytes, Kopien) ohne jede Kennung — hier steht nichts über einen Menschen oder ein Haus (3217ce).' },
  al_id_exemptions: {
    gruppe: 'al_id_freibrief',
    beschreibung: 'Vermerk, dass deine AL-ID besonders geschützt ist.',
    wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),
    spalten: ['al_id', 'note', 'created_at'],
    weggelassen: {},
  },
  al_id_vouchers: {
    gruppe: 'al_id_gutscheine',
    beschreibung: 'Gutscheine, mit denen deine AL-ID umziehen kann.',
    wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),
    // `praefix`/`kern_min`/`kern_max` kamen mit dem OFFENEN Gutschein dazu
    // (1342es): steht keine AL-ID auf dem Zettel, trägt er ein Muster, und der
    // Einlösende sucht sich seine Nummer daraus. Sie stehen hier bei den
    // ausgegebenen Spalten, weil sie denselben Zettel beschreiben wie `code` und
    // `created_at` — es gibt an ihnen nichts zu schützen, also gäbe es auch
    // keinen Grund, den man unter `weggelassen` ehrlich hinschreiben könnte.
    //
    // Heute stehen sie in jeder ausgegebenen Zeile leer: die Auswahl greift über
    // `al_id`, und die bleibt beim offenen Gutschein auch nach dem Einlösen NULL
    // (nur `redeemed_at` wird gesetzt) — in eine Auskunft kommen also nur feste
    // Zettel. Genau darum stehen sie hier und nicht unter `weggelassen`: bindet
    // das Einlösen den offenen Gutschein später an eine AL-ID, geht das Muster
    // von selbst mit hinaus, statt still zu fehlen.
    spalten: ['code', 'al_id', 'created_at', 'redeemed_at', 'praefix', 'kern_min', 'kern_max'],
    weggelassen: {},
  },
  al_id_swap_orders: {
    gruppe: 'al_id_ruecknahme',
    beschreibung: 'Auftrag, eine AL-ID zurückzunehmen, und der Grund dafür.',
    // 1491k. Zwei Wege, und es müssen zwei sein — die Nummer wechselt ja gerade
    // den Besitzer, an dem sonst alles hängt:
    //   * OFFEN und die Nummer ist heute deine → der Tausch steht dir bevor.
    //   * ERLEDIGT → die Nummer ist nicht mehr deine, getroffen hat er aber
    //     dich. Was das belegt, steht auf deiner EIGENEN Zeile: `forced_word`
    //     in `al_id_registry`/`al_id_account_anchor` hält die alte Nummer fest.
    // Der `done_at IS NULL`-Riegel am ersten Weg ist der Grund, warum der
    // zweite nicht reicht und umgekehrt: eine zurückgenommene Nummer wird
    // wieder frei (`isAlIdTaken` fragt nur, wer sie HEUTE trägt). Ohne den
    // Riegel bekäme der NÄCHSTE Träger den Auftrag eines Fremden zu lesen, und
    // dem Getroffenen fiele derselbe Auftrag aus der Auskunft — genau verkehrt
    // herum. Der Grund selbst ist ihm ohnehin zugesagt: er steht 90 Tage in der
    // Meldung beim Anmelden (`alIdSwapOrderNote`), ein stiller Tausch soll es
    // nie geben. Eine Auskunft, die ihn verschweigt, wäre die zweite Fassung
    // derselben Zusage — und die schlechtere.
    wo: (ctx) => {
      const zweige = [];
      const params = [];
      if (ctx.alIds.length) {
        zweige.push(`(${inListe('al_id', ctx.alIds)} AND done_at IS NULL)`);
        params.push(...ctx.alIds);
      }
      if (ctx.erzwungeneWorte.length) {
        zweige.push(inListe('al_id', ctx.erzwungeneWorte));
        params.push(...ctx.erzwungeneWorte);
      }
      return { sql: zweige.join(' OR '), params };
    },
    spalten: ['al_id', 'note', 'created_at', 'done_at'],
    weggelassen: {},
  },

  // ── Verwalter ───────────────────────────────────────────────────────────
  // 1375j: `guardian_audit_log` und damit die Gruppe `verwalter_verlauf` sind
  // hier WEG. Der Verlauf liegt auf den Geräten (1375h/i) und geht über den
  // lokalen Eigen-Export mit hinaus (`gdpr-export.ts`, Kategorie
  // `verwalter_verlauf`) — die Auskunft verliert also nichts, sie holt es nur
  // woanders her.

  // ── Häuser, die dieser Mensch gegründet hat ─────────────────────────────
  public_spaces: {
    gruppe: 'meine_haeuser',
    beschreibung: 'Häuser, die du gegründet hast, wie sie in der Suche stehen.',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'name', 'beschreibung', 'sprache', 'tags', 'mitgliederzahl',
      'gruender_id', 'erstellt_am', 'letzte_aktivitaet', 'oeffentlich', 'fsk',
      'fsk_levels', 'join_identity'],
    weggelassen: {},
  },
  space_subscriptions: {
    gruppe: 'haus_abos',
    beschreibung: 'Gründer-Eintrag und Zahlungs-Zustand deiner Häuser.',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'gruender_id', 'paid_until', 'auto_renew', 'pay_status',
      'created_at', 'updated_at', 'founder_gone_action'],
    weggelassen: {
      // 1617 Schritt E: Der Zeitstempel „ab hier laufen die 60 Tage, dann fällt
      // dieses Haus". Er wird gesetzt, WENN das Gründer-Konto weggefallen ist —
      // und ein weggefallenes Konto exportiert nichts mehr. In einer Auskunft
      // steht er also entweder gar nicht (der Regelfall) oder auf NULL, und ein
      // Feld, das immer leer ist, sagt dem Leser nichts. Er ist außerdem kein
      // Datum ÜBER den Menschen, sondern über das Schicksal seines Hauses.
      //
      // Der Eintrag steht hier und nicht in `spalten`, damit die Entscheidung
      // nachlesbar ist — der Wächter verlangt für jede Spalte eine.
      founder_gone_at: 'Frist-Stempel „dieses Haus fällt in 60 Tagen". Er entsteht erst, wenn das Gründer-Konto weg ist — dann kann es nichts mehr exportieren; in einer lebenden Auskunft steht er immer auf NULL.',
    },
  },
  fsk_approved_spaces: {
    gruppe: 'haus_freigaben',
    beschreibung: 'Von Hand erteilte Altersfreigaben für deine Häuser.',
    wo: (ctx) => ({ sql: inListe('gruender_id', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'fsk_stufe', 'fsk_stufen', 'code_erstellt_am', 'code_gueltig_bis',
      'code_eingeloest', 'letzter_heartbeat', 'gruender_id', 'revoked_at'],
    weggelassen: {
      freischaltcode: 'Zugangs-Wert (Alt-Feld). Wer ihn hat, kann eine Freigabe einlösen.',
    },
  },
  space_founder_fsk: {
    gruppe: 'haus_gruendungsstufe',
    beschreibung: 'Die Altersstufe, mit der deine Häuser gegründet wurden.',
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    spalten: ['space_id', 'fsk_stufen'],
    weggelassen: {},
  },
  // Der bewegliche Teil neben der Gründungs-Stufe darüber (1714): was der
  // Gründer seinem Haus SELBST gegeben hat, mit UPDATE statt einmalig. Beides
  // steht über IHN — welche Altersstufen er für sein Haus gewählt hat und wann
  // —, also gehört es genauso in die Auskunft und mit demselben `wo`.
  // 3400 — when WE raised a house's age rating: our statement of reasons (DSA
  // Art. 17). It is about the founder's house, so it is in his export; the
  // ticket of the report behind it is the reporter's, not his.
  space_fsk_floor: {
    gruppe: 'haus_stufe_von_aregoland',
    beschreibung: 'Wenn Aregoland die Altersstufe eines deiner Häuser hochgesetzt hat: von welcher auf welche Stufe, wann, der Grund und unsere Begründung.',
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    spalten: ['space_id', 'level', 'from_level', 'set_at', 'category', 'reason', 'by_report', 'delisted'],
    weggelassen: {
      ticket: 'Die Nummer der Meldung, die es ausgelöst hat — sie gehört dem Menschen, der gemeldet hat, nicht dir.',
    },
  },
  space_own_fsk: {
    gruppe: 'haus_eigene_stufe',
    beschreibung: 'Die Altersstufen, die du deinen Häusern selbst gegeben hast, und wann.',
    wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),
    // 1714ao: `fsk_floor` ist die mitgeschriebene Untergrenze von `fsk_stufen`
    // (`fskLevelsFloor`), gegen die der SQL-Vorfilter in `GET /spaces` vergleicht.
    // Abgeleitet — `weggelassen` waere vertretbar; sie steht trotzdem in der
    // Auskunft, weil eine Zeile, die den gespeicherten Wert verschweigt, den
    // Leser fragen laesst, ob es noch mehr gibt.
    spalten: ['space_id', 'fsk_stufen', 'gesetzt_am', 'fsk_floor'],
    weggelassen: {},
  },
  // 1617 Schritt D: der Antrag auf Gründer-Übertragung eines Hauses (Card 6.117).
  //
  // BEIDE SEITEN: an dieser Zeile hängen ZWEI Menschen. Wer sie gestellt hat, hat eine
  // Entscheidung über sein Haus getroffen; wer darin benannt ist, dem ist ein
  // Haus angeboten worden — beides ist ein Datum über den jeweiligen Menschen,
  // und Art. 15 fragt nicht danach, wer den Vorgang ausgelöst hat.
  //
  // Die Kennung des ANDEREN geht dabei nicht mit hinaus. Maßstab 2, wortgleich
  // zum Verwalter oben: die Beziehung ist dein Datum, die Kennung des anderen
  // ist seins. `nachbereiten` leert darum die Gegenseite und setzt stattdessen
  // hin, welche Rolle DU in diesem Vorgang hattest — die Tatsache bleibt, die
  // Kennung fällt.
  //
  // Was ein Mensch bei uns zur Prüfung liest — Name des künftigen Gründers,
  // Institution, Rückfrage-Adresse, Begründung — hat der Antragsteller
  // getippt. Name, Institution und Adresse sind aber Angaben ÜBER den
  // künftigen Gründer (3398, Art. 14/15): sie gehen an beide hinaus. Nur die
  // Begründung bleibt beim Antragsteller — sie ist seine Sicht auf sein Haus
  // (`nachbereiten` unten).
  space_founder_transfer_requests: {
    gruppe: 'gruender_uebertragungen',
    beschreibung: 'Anträge auf Gründer-Übertragung eines Hauses: die du gestellt hast und die, in denen du als künftiger Gründer benannt bist — mit Zustand, Zeitpunkten, dem Grund einer Ablehnung und dem, was der Antragsteller uns über den künftigen Gründer angegeben hat (Name, Einrichtung, E-Mail).',
    wo: (ctx) => ({
      sql: `(${inListe('gruender_id', ctx.geraete)} OR ${inListe('neuer_gruender_id', ctx.geraete)})`,
      params: [...ctx.geraete, ...ctx.geraete],
    }),
    spalten: ['id', 'space_id', 'gruender_id', 'neuer_gruender_id',
      'empfaenger_name', 'institution', 'email', 'begruendung',
      'status', 'rejection_reason', 'founder_verified_at', 'approved_at', 'completed_at',
      'created_at', 'updated_at'],
    weggelassen: {
      // Kein Verwaltungs-Feld, sondern ein GÜLTIGER NACHWEIS: die vom
      // abgebenden Gründer mit seinem Konto-Schlüssel unterschriebene Übergabe.
      // Wer sie hat, hält das Stück, mit dem die Mitglieder eines Hauses den
      // Gründer-Wechsel annehmen — derselbe Maßstab wie beim Kalender-Zugang
      // und beim Freischaltcode: so etwas gehört nicht in eine Datei, die durch
      // fremde Hände geht. Sie trägt außerdem die öffentlichen Schlüssel des
      // anderen Menschen.
      uebergabe_json: 'Unterschriebener Übergabe-Nachweis. Wer ihn hat, hält das Stück, mit dem ein Haus den Gründer wechselt — er gehört nicht in eine Datei, die durch fremde Hände geht. Dass und wann übertragen wurde, steht daneben.',
      // 1617s: Die ZWEITE Hälfte desselben Nachweises — unsere Unterschrift
      // unter die Freigabe. Seit 1617s wirkt eine Übergabe auf fremden Geräten
      // nur mit ihr; sie ist damit genauso wenig ein Verwaltungs-Feld wie die
      // Urkunde daneben, sondern der Teil, den der abgebende Gründer gerade
      // NICHT selbst herstellen kann. Beides zusammen ist das Werkzeug für den
      // Gründerwechsel, und zusammen liegen sie in dieser Zeile.
      //
      // Was dem Menschen dadurch nicht fehlt: DASS wir freigegeben haben und
      // WANN, steht in `status` und `approved_at` — also in der Auskunft. Es
      // fehlt nur der kryptografische Beleg, und der sagt ihm nichts über sich,
      // was er nicht schon daneben liest.
      approval_signature: 'Unsere Unterschrift unter die Freigabe — die zweite Hälfte des Übergabe-Nachweises. Sie gehört aus demselben Grund nicht in die Datei wie die Urkunde selbst. Dass und wann freigegeben wurde, steht als Zustand und Zeitpunkt daneben.',
    },
    nachbereiten: (zeilen, ctx) => zeilen.map((z) => {
      const meins = (id) => ctx.geraete.includes(id);
      const gestellt = meins(z.gruender_id);
      return {
        ...z,
        // Die Gegenseite fällt weg — ihre Kennung ist das Datum des anderen
        // Menschen. Was DU in diesem Vorgang warst, steht stattdessen da.
        gruender_id: gestellt ? z.gruender_id : null,
        neuer_gruender_id: gestellt ? null : z.neuer_gruender_id,
        // 3398: what the requester gave us about the named person is that
        // person's data too — only the requester's own reasoning stays his.
        begruendung: gestellt ? z.begruendung : null,
        // 2912ab: the reason of a refusal is written for the requester (it can
        // name his institution), and when he was verified is his — the named
        // future founder sees the state and the times, not these two.
        rejection_reason: gestellt ? z.rejection_reason : null,
        founder_verified_at: gestellt ? z.founder_verified_at : null,
        deine_rolle: gestellt ? 'du hast die Übertragung beantragt' : 'du bist als künftiger Gründer benannt',
      };
    }),
  },
  invite_registry: {
    gruppe: 'einladungen',
    beschreibung: 'Einladungs-Codes, die du ausgestellt hast.',
    // 3510en: the codes you laid — an admin's code names the house's founder
    // as `founder_id` (the addressee, another person's id: out) and you as
    // `issuer_id` (in).
    wo: (ctx) => ({ sql: inListe('COALESCE(issuer_id, founder_id)', ctx.geraete), params: ctx.geraete }),
    spalten: ['space_id', 'space_name', 'role', 'founder_name',
      'created_at', 'last_heartbeat', 'expires_at', 'single_use', 'join_identity', 'issuer_id'],
    weggelassen: {
      founder_id: 'An wen eine Anfrage mit dem Code geht — bei deinem eigenen Code du selbst, bei einem Code als Admin der Gründer des Hauses, also die Kennung eines anderen Menschen. Für welches Haus der Code gilt, steht dabei.',
      sealed: 'Verschlüsselte Hülle — der Server kann sie nicht lesen, sie sagt dir also nichts, was nicht schon danebensteht.',
      // 2912ab: the code alone opens the house (`GET /invite/:code` hands out
      // house, role and the sealed names, the key comes from the code itself) —
      // a bearer value like the CalDAV token and the unlock code.
      // 3005: the reader's id, not the issuer's — another person's data.
      claimed_by: 'Die Kennung des Menschen, der eine Einmal-Einladung zuerst geöffnet hat — das ist seine Angabe, nicht deine; sie gehört in keine Auskunft über dich.',
      short_code: 'Der Einladungs-Code selbst. Wer ihn hat, kann damit in dein Haus — so etwas gehört nicht in eine Datei, die durch fremde Hände geht. Welche Einladung es ist, wann und für welches Haus, steht daneben; den Code zeigt dir die App.',
    },
  },

  // ── Was dieser Mensch bei ANDEREN angefragt hat ─────────────────────────
  join_requests: {
    gruppe: 'meine_beitritts_anfragen',
    beschreibung: 'Deine eigenen Beitritts-Anfragen an fremde Häuser.',
    // NUR die eigenen Anfragen (`user_id`). Anfragen AN meine Häuser sind das
    // Datum des Anfragenden, nicht meins (Maßstab 1).
    wo: (ctx) => ({ sql: inListe('user_id', ctx.geraete), params: ctx.geraete }),
    // 1220j: Die Antwort bleibt jetzt liegen, bis du sie abholst. Die
    // Entscheidung und ihr Zeitpunkt sind der Ausgang DEINER eigenen Anfrage —
    // sie gehören genauso in die Auskunft wie die Anfrage selbst.
    // 1291f: Im Beitritts-Weg reist beidseitig ein Schlüssel-Bündel mit, damit
    // Gründer und Anfragender ohne Gleichzeitigkeit eine Sitzung bekommen.
    // `user_bundle` ist DEIN eigenes (die Zeilen hier sind über `user_id`
    // ohnehin nur deine eigenen Anfragen) — öffentliches Schlüssel-Material
    // deines Geräts, genau wie `public_key` bei den Haus-Knoten, also drin.
    // `response_bundle` ist das des Gründers und fällt nach Maßstab 2 weg.
    // 2945ak: `via_guardian` — ob deine Anfrage über deinen Verwalter kam. Das
    // ist ein Merkmal DEINER Anfrage (der Gründer sieht es nie), also drin.
    // 2952c: `user_public_key_jwk` and `user_seal_cert` are your own device's
    // public key and seal certificate, sent with your request — like
    // `user_bundle`, so in.
    // 3382af: `invite_role` — the role the invite code your request came with
    // was laid for (admin, else empty). A trait of YOUR request, so in.
    // 3510do: `response_node_id` — the house's node that answered your request
    // for the founder (empty when a founder device did). Part of the outcome
    // of YOUR request, like `response_action`, so in.
    // 3510do: `via_invite` — whether your request came with a live code of the
    // one you asked. A trait of YOUR request, like `via_guardian`, so in.
    // 3510en: `invite_issuer` — who laid that code: another person's id, like
    // `gruender_id`, so out. 3510eo: `node_sealed` — ciphertext, like `sealed`.
    spalten: ['id', 'user_id', 'user_name', 'space_id', 'status', 'erstellt_am',
      'response_action', 'beantwortet_am', 'user_bundle', 'via_guardian',
      'user_public_key_jwk', 'user_seal_cert', 'invite_role', 'response_node_id', 'via_invite'],
    weggelassen: {
      gruender_id: 'Kennung eines anderen Menschen (der Gründer des Hauses). Welches Haus du angefragt hast, steht dabei.',
      sealed: 'Verschlüsselte Hülle — der Server kann sie nicht lesen.',
      node_sealed: 'Verschlüsselte Hülle für den Knoten des Hauses — der Server kann sie nicht lesen.',
      invite_issuer: 'Kennung des Menschen, der dir den Einladungs-Code gegeben hat — die Kennung eines anderen Menschen. Dass deine Anfrage mit einem Code kam, steht dabei.',
      response_sealed: 'Verschlüsselte Hülle mit der Antwort — der Server kann sie nicht lesen. Darin stehen Name und Beschreibung des Hauses und der Name des Gründers; das ist deren Datum, und die Entscheidung selbst steht daneben.',
      response_bundle: 'Das öffentliche Schlüssel-Bündel des Gründers — es rechnet sich auf die Kennung SEINES Geräts, ist also die Kennung eines anderen Menschen. Dass deine Anfrage beantwortet wurde und wie, steht als eigenes Feld dabei.',
    },
  },
  space_channel_acl: {
    gruppe: 'lesekreise',
    beschreibung: 'Kanäle, in deren Lesekreis du stehst (ohne die Kennungen der anderen Leser).',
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
    beschreibung: 'Haus-Knoten (eigene Hardware), die du beansprucht oder zurückgezogen hast.',
    wo: (ctx) => ({
      sql: `(${inListe('claimed_by', ctx.geraete)} OR ${inListe('revoked_by', ctx.geraete)})`,
      params: [...ctx.geraete, ...ctx.geraete],
    }),
    // 3400u: `page_url` — where the node serves the house's public page.
    // 3510aj: `kind` — main node or traffic node.
    // 3510am: the founder's house grant for it (signed in the app), whether it
    // holds and its stamp.
    // 3510cn: `olm_bundle` — the node's public 1:1 keys, signed by its node key.
    // 5567: `house_line` — the node's own wss address for members, signed by its node key.
    spalten: ['id', 'space_id', 'public_key', 'label', 'scoped_rooms', 'status',
      'registered_at', 'last_seen_at', 'revoked_at', 'page_url', 'kind',
      'grant_json', 'grant_active', 'grant_issued_at', 'olm_bundle', 'house_line'],
    weggelassen: {
      claimed_by: 'Kennung — kann ein anderer Mensch sein (nicht jeder Knoten deines Hauses gehört dir). Ob DU ihn beansprucht hast, steht als eigenes Feld dabei.',
      revoked_by: 'Kennung — kann ein anderer Mensch sein. Ob DU ihn zurückgezogen hast, steht als eigenes Feld dabei.',
      // 3510eu
      mls_epoch: 'Ein Zähler der Verschlüsselungs-Gruppe des Hauses (wie oft sich ihre Mitgliedschaft geändert hat) — er sagt nichts über dich.',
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
    beschreibung: 'Noch offene Anmeldungen von Haus-Knoten durch dich.',
    wo: (ctx) => ({ sql: inListe('claimed_by', ctx.geraete), params: ctx.geraete }),
    spalten: ['public_key', 'proposed_label', 'announced_at', 'expires_at', 'claimed_at',
      'claimed_by', 'claimed_node_id', 'proposed_space_id', 'proposed_rooms', 'proposed_at'],
    weggelassen: {
      token: 'Zugangs-Wert. Wer ihn hat, kann den Knoten übernehmen.',
    },
  },
  // ── Nur als Kategorie: die Sperren (Aras 1142m) ──────────────────────────
  aregoland_soft_blocks: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },
  space_bans: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },
  aregoland_contact_bans: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },
  // 1162g: Gehört zur Durchsetzung derselben Sperren und wird darum genauso
  // behandelt. Die Zeile hält fest, dass ein Gerät einen Anker verlassen hat,
  // gegen den ein Bann läuft — sie sagt über den Menschen nichts, was die
  // Sperre selbst nicht schon sagt, und trägt sonst nur seine eigene Geräte-ID.
  device_ban_anchor_carry: { nur_kategorie: 'Sperren — siehe SPERREN_KATEGORIE.' },

  // ── Nicht im Export, jeweils mit Grund ──────────────────────────────────
  al_id_counters: { nicht_im_export: 'Reiner Zählerstand, nennt keinen Menschen.' },
  al_id_sweep_state: { nicht_im_export: 'Merker über UNSERE Arbeit (welches Sperrlisten-Muster durchgelaufen ist), nicht über einen Menschen.' },
  space_al_id_assignments: { nicht_im_export: 'Vermerk über eine HAUS-Nummer (AL-H-…), ohne Haus- und ohne Personen-Bezug. Eine Personen-AL-ID steht dort nie.' },
  server_keys: { nicht_im_export: 'Schlüssel des Servers, kein Personen-Bezug.' },
  lifetime_counters: { nicht_im_export: 'Anonyme Summen, keine Person darin.' },
  // 1349e: Der Grund stand hier als „der Server kann sie keinem Menschen
  // zuordnen" — das stimmte nicht. Es gibt keine Personen-SPALTE, aber die
  // Nutzlast trägt die Geräte-ID im Klartext (der Public-Key reist offen mit,
  // 554), und seit 1349e steht daneben `qr_only` — abgeleitet aus der Stufe des
  // Ausstellers. Zuordenbar ist die Zeile also sehr wohl. Sie bleibt trotzdem
  // draußen, aber aus dem Grund, der wirklich trägt: sie lebt fünf Minuten und
  // ist beim ersten Einlösen weg. Wer exportiert, hat längst keine mehr — eine
  // leere Spalte im Export wäre die einzige Wirkung. Nichts davon steht länger
  // als der Code selbst, und die Stufe kennt der Server ohnehin am Anker.
  pairing_codes: { nicht_im_export: 'Kopplungs-Codes: fünf Minuten Lebensdauer, beim ersten Einlösen weg. Zuordenbar wären sie über die Geräte-ID in der Nutzlast — aber zum Zeitpunkt eines Exports existiert keine Zeile mehr, die etwas zu sagen hätte.' },
  deleted_device_ids: { nicht_im_export: 'Grabstein einer gelöschten Geräte-ID. Was die ID einem Konto zuordnen würde (die Zeile in eudi_identity_link), ist bei der Löschung gerade mitgegangen — der Server kann den Grabstein also keinem lebenden Konto mehr zuordnen.' },
  deleted_eudi_traces: { nicht_im_export: 'Spur eines GELÖSCHTEN Kontos. Existiert das Konto noch, gibt es die Zeile nicht; existiert die Zeile, gibt es kein Konto, das exportieren könnte.' },
};

/** Alle Tabellen, die eine echte Zeilen-Ausgabe haben (der Rest ist Kategorie/Grund). */
export function exportierendeTabellen() {
  return Object.entries(EXPORT_TABELLEN).filter(([, e]) => Array.isArray(e?.spalten));
}

/**
 * Die Einordnungs-Frage an einem ECHTEN Schema: welche Tabelle, welche Spalte
 * hat keine Klasse — und welcher Eintrag hier hat kein Gegenstück (2458).
 *
 * Gestellt wird sie beim Server-Start, gleich nach `initDb()` (server.js): wer
 * eine Tabelle oder Spalte anlegt, ohne sie hier einzuordnen, bekommt schon
 * beim ersten eigenen Start den Satz dazu — nicht erst am Gate, auf einer Strecke,
 * die alle trifft (2456b B4, sieben Mal verfehlt). Dieselbe Rechnung benutzt
 * `account-export-scope-guard.mjs`; zwei Fassungen liefen auseinander.
 *
 * `schema`: `{ tabellen: string[], spalten: { [tabelle]: string[] } }`.
 * Gibt je Lücke einen fertigen Text zurück, samt Eintrag zum Einsetzen; leer
 * heisst vollständig.
 */
export function einordnungsLuecken(schema) {
  const luecken = [];
  const echteTabellen = schema.tabellen;

  for (const t of echteTabellen) {
    if (t in EXPORT_TABELLEN) continue;
    const s = schema.spalten[t] ?? [];
    luecken.push([
      `Tabelle \`${t}\` steht in der Datenbank, aber nicht in EXPORT_TABELLEN`,
      '    (signaling-server/account-export.js).',
      '',
      `    Ihre echten Spalten: ${s.join(', ') || '(keine)'}`,
      '',
      '    Trag EINE der drei Formen ein:',
      '',
      ...eintragsVorschlag(t, s),
    ].join('\n'));
  }

  for (const t of Object.keys(EXPORT_TABELLEN)) {
    if (echteTabellen.includes(t)) continue;
    luecken.push([
      `Tabelle \`${t}\` steht in EXPORT_TABELLEN, gibt es aber nicht`,
      '    (Tippfehler, oder die Tabelle wurde entfernt und der Eintrag blieb stehen).',
      '',
      `    Nimm den Eintrag \`${t}\` aus EXPORT_TABELLEN heraus.`,
    ].join('\n'));
  }

  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    const echt = schema.spalten[tabelle];
    if (!echt) continue; // Tabelle gibt es gar nicht — steht schon oben.
    const eingeordnet = [...eintrag.spalten, ...Object.keys(eintrag.weggelassen ?? {})];
    const nichtEingeordnet = echt.filter((c) => !eingeordnet.includes(c));
    const erfunden = eingeordnet.filter((c) => !echt.includes(c));
    if (nichtEingeordnet.length) {
      luecken.push([
        `Tabelle \`${tabelle}\` exportiert, aber diese Spalten sind nicht eingeordnet:`,
        `    ${nichtEingeordnet.join(', ')}`,
        '',
        '    Jede kommt entweder in `spalten` (dann steht sie in der Auskunft) oder',
        '    in `weggelassen` mit Grund (mind. 10 Zeichen, damit die Entscheidung',
        '    nachlesbar bleibt):',
        '',
        `       spalten: [..., ${nichtEingeordnet.map((c) => `'${c}'`).join(', ')}],`,
        '       weggelassen: {',
        ...nichtEingeordnet.map((c) => `         ${c}: '<Grund>',`),
        '       },',
      ].join('\n'));
    }
    if (erfunden.length) {
      luecken.push([
        `Tabelle \`${tabelle}\`: diese eingeordneten Spalten gibt es gar nicht:`,
        `    ${erfunden.join(', ')}`,
        '',
        `    Echte Spalten sind: ${echt.join(', ')}`,
        '',
        '    Nimm sie aus `spalten`/`weggelassen` heraus oder korrigier den Namen.',
      ].join('\n'));
    }
    const ohneGrund = Object.entries(eintrag.weggelassen ?? {})
      .filter(([, grund]) => typeof grund !== 'string' || grund.trim().length < 10)
      .map(([sp]) => sp);
    if (ohneGrund.length) {
      luecken.push([
        `Tabelle \`${tabelle}\`: diese weggelassenen Spalten nennen keinen Grund:`,
        `    ${ohneGrund.join(', ')}`,
        '',
        '    Ein leeres Feld wäre eine Entscheidung, die niemand mehr nachlesen kann.',
        '    Schreib je Spalte einen Satz (mind. 10 Zeichen), warum sie draussen bleibt.',
      ].join('\n'));
    }
  }
  // 2912ab: `buildAccountExport` writes `daten[gruppe]` — two tables under one
  // group name would overwrite each other silently, and the first one's rows
  // would fall out of the export without anything going red.
  const gruppen = new Map();
  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    if (!gruppen.has(eintrag.gruppe)) gruppen.set(eintrag.gruppe, []);
    gruppen.get(eintrag.gruppe).push(tabelle);
  }
  for (const [gruppe, tabellen] of gruppen) {
    if (tabellen.length < 2) continue;
    luecken.push([
      `Gruppe \`${gruppe}\` steht an mehreren Tabellen: ${tabellen.join(', ')}`,
      '    Im Export überschreiben sie einander still — die Zeilen der einen fehlten.',
      '    Gib jeder Tabelle ihre eigene `gruppe`.',
    ].join('\n'));
  }
  return luecken;
}

/** Womit der Server endet, wenn er wegen einer Lücke nicht startet — der Wächter erkennt es daran. */
export const EINORDNUNG_EXIT = 78;

/** Die Lücken als ein Block zum Ausgeben — derselbe Wortlaut am Start und im Wächter. */
export function einordnungsBericht(luecken) {
  const strich = '─'.repeat(72);
  return [
    '',
    strich,
    ` EXPORT-EINORDNUNG UNVOLLSTÄNDIG — ${luecken.length} ${luecken.length === 1 ? 'Lücke' : 'Lücken'}`,
    strich,
    '',
    'Jede Tabelle und jede Spalte der Datenbank muss in EXPORT_TABELLEN',
    '(signaling-server/account-export.js) eingeordnet sein: gehört sie in die',
    'Art.-15-Auskunft des Menschen oder nicht? Hier steht ALLES, was heute fehlt —',
    'trag es in EINEM Zug nach.',
    '',
    ...luecken.map((l, i) => `[${i + 1}] ${l}\n`),
    strich,
  ].join('\n');
}

/**
 * Die drei Eintragsformen, fertig zum Einsetzen. Der `wo`-Vorschlag richtet sich
 * nach den echten Spalten der Tabelle: `sammleKontoKontext` liefert `geraete`,
 * `haeuser`, `alIds`, `erzwungeneWorte` und `anker`.
 */
function eintragsVorschlag(tabelle, spalten) {
  const hat = (c) => spalten.includes(c);
  const wo = hat('device_id') ? `wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),`
    : hat('space_id') ? `wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),`
    : hat('al_id') ? `wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),`
    : `wo: (ctx) => ({ sql: inListe('<spalte>', ctx.geraete), params: ctx.geraete }), // Spalte selbst wählen`;
  const liste = spalten.map((c) => `'${c}'`).join(', ');
  return [
    '    a) Sie gehört in die Auskunft:',
    `       ${tabelle}: {`,
    `         gruppe: '${tabelle}',`,
    `         beschreibung: '<ein Satz, mind. 20 Zeichen: was hier über den Menschen steht>',`,
    `         ${wo}`,
    `         spalten: [${liste}],`,
    '         weggelassen: {},',
    '       },',
    '       Die `beschreibung` im selben Zug in alle 27 Sprachen übersetzen:',
    `       src/app/lib/gdpr-export-words/<sprache>.json, Schlüssel group_${tabelle} (gruppe).`,
    '',
    '    b) Nur als Kategorie nennen (der Sperren-Fall):',
    `       ${tabelle}: { nur_kategorie: '<Grund>' },`,
    '',
    '    c) Gar nicht in den Export:',
    `       ${tabelle}: { nicht_im_export: '<Grund: warum steht hier nichts über einen Menschen>' },`,
  ];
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
  // 3301 (F2): a device of a separated profile — the profile's own devices.
  const profil = anker ? null : (() => {
    const r = db.exec(
      `SELECT eudi_hash, COALESCE(profile_root, device_id) FROM eudi_identity_link WHERE device_id = ? AND is_separated = 1 LIMIT 1`,
      [deviceId]);
    return (r.length && r[0].values.length) ? { anker: r[0].values[0][0], root: r[0].values[0][1] } : null;
  })();
  if (profil) {
    const r = db.exec(
      `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_separated = 1 AND COALESCE(profile_root, device_id) = ?`,
      [profil.anker, profil.root]);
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
  if (profil) {
    const rProfil = db.exec(`SELECT al_id FROM al_id_profile_anchor WHERE profile_root = ?`, [profil.root]);
    if (rProfil.length) for (const [a] of rProfil[0].values) { if (a) alIds.add(a); }
  }

  // Die Nummern, die diesem Konto einmal WEGGENOMMEN wurden (1491k). Sie stehen
  // auf seinen eigenen Zeilen, nicht in `al_id_registry.al_id` — dort steht
  // längst die neue. Ohne sie fiele der Rücknahme-Auftrag ausgerechnet dem aus
  // der Auskunft, den er getroffen hat.
  const erzwungeneWorte = new Set();
  const rZwang = db.exec(
    `SELECT forced_word FROM al_id_registry WHERE ${inListe('device_id', geraeteListe)}`, geraeteListe);
  if (rZwang.length) for (const [w] of rZwang[0].values) { if (w) erzwungeneWorte.add(w); }
  if (anker) {
    const rZwangAnker = db.exec(`SELECT forced_word FROM al_id_account_anchor WHERE eudi_hash = ?`, [anker]);
    if (rZwangAnker.length) for (const [w] of rZwangAnker[0].values) { if (w) erzwungeneWorte.add(w); }
  }
  if (profil) {
    const rZwangProfil = db.exec(`SELECT forced_word FROM al_id_profile_anchor WHERE profile_root = ?`, [profil.root]);
    if (rZwangProfil.length) for (const [w] of rZwangProfil[0].values) { if (w) erzwungeneWorte.add(w); }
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
    profil,
    alIds: [...alIds],
    erzwungeneWorte: [...erzwungeneWorte],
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
 * Die acht Angaben aus Art. 15 Abs. 1 DSGVO (1142o).
 *
 * 6785: the app shows every sentence of this block (and each `beschreibung` of
 * EXPORT_TABELLEN) in its own language in the archive's `auskunft.txt`. It finds
 * the translation by the exact German sentence (`src/app/lib/gdpr-export-words/`):
 * whoever changes a sentence here changes it there in all 27 files in the same
 * go. A sentence without its translation stands there in German, never wrong.
 *
 * Eine Auskunft ist mehr als die Daten selbst: sie muss sagen, WOZU wir sie
 * verarbeiten, WELCHE Kategorien es sind, WER sie bekommt, WIE LANGE wir sie
 * halten, WELCHE Rechte der Mensch hat, dass er sich BESCHWEREN kann, WOHER die
 * Daten stammen und ob AUTOMATISCH über ihn entschieden wird. Vorher stand hier
 * ein einzelner Freitext-Satz (`hinweis`) — der trug davon zwei Punkte.
 *
 * ZWEI REGELN, nach denen die Texte hier gebaut sind:
 *
 *  1. **Die Fristen werden NICHT neu formuliert.** Sie stehen in der
 *     Aufbewahrungs-Tabelle in `Doku/Aregoland.md` und öffentlich in
 *     `public/konto-loeschen.html`. Eine dritte Fassung liefe irgendwann
 *     auseinander, und dann wäre die Fristen-Zusage nach R6 nicht mehr gedeckt.
 *     `speicherdauer` verweist darum auf die vorhandene Quelle, statt Zahlen zu
 *     wiederholen.
 *  2. **Die Kategorien werden nicht von Hand gepflegt**, sondern aus
 *     `EXPORT_TABELLEN` abgeleitet. Eine Liste, die jemand nebenher pflegen
 *     müsste, wäre spätestens beim nächsten neuen Feld falsch — und eine falsche
 *     Auskunft ist schlimmer als eine knappe.
 *
 * Alles Übrige deckt sich wörtlich mit dem, was wir öffentlich sagen
 * (`public/datenschutz.html`): Hosting, Push-Dienste, Rechte, Behörden. Wer eine
 * dieser Angaben ändert, ändert sie dort zuerst.
 */
function baueArt15Auskunft(daten) {
  const kategorien = [];
  for (const [, eintrag] of exportierendeTabellen()) {
    kategorien.push({
      gruppe: eintrag.gruppe,
      beschreibung: eintrag.beschreibung,
      zeilen: (daten[eintrag.gruppe] ?? []).length,
    });
  }
  return {
    was_das_ist: 'Auskunft nach Art. 15 DSGVO über die Daten, die der Aregoland-Server '
      + 'zu deinem KONTO hält — über alle deine Geräte hinweg, nicht nur über das, mit '
      + 'dem du gefragt hast. Inhalte (Nachrichten, Anrufe, Profile, Termine) liegen '
      + 'NICHT auf dem Server: sie sind Ende-zu-Ende verschlüsselt und liegen auf den '
      + 'Geräten. Die exportierst du in derselben Datei über „Meine Daten exportieren" in der App.',
    verantwortlicher: 'Das Aregoland-Projekt. Anschrift und Datenschutz-Kontakt stehen '
      + 'unter https://aregoland.eu/datenschutz (Abschnitt 1). Fragen zu dieser Auskunft: '
      + 'support@aregoland.de.',
    // lit. a
    zwecke: [
      'Nachrichten und Anrufe zwischen deinen und fremden Geräten vermitteln (der Server verbindet, er liest nicht mit).',
      'Deine Geräte als EIN Konto zusammenhalten und dein Konto wiederherstellbar machen.',
      'Kinderschutz: Altersstufen und die Verwalter-Beziehung durchsetzen.',
      'Missbrauchsprävention: Sperren wirken lassen und verlorene Geräte aussperren.',
      'Push-Benachrichtigungen zustellen, damit dich etwas auch bei geschlossener App erreicht.',
      'Häuser auffindbar machen, Beitritte und Einladungen abwickeln.',
      'Gesetzliche Impressumspflicht für öffentlich erreichbare Haus-Adressen erfüllen.',
      'NICHT: Werbung, Reichweiten-Messung, Nutzer-Profile, Weiterverkauf. Das gibt es bei Aregoland nicht und ist auch nicht vorgesehen.',
    ],
    // lit. b — abgeleitet, siehe Regel 2 oben
    kategorien,
    kategorien_ohne_werte: [
      { gruppe: 'eudi_anker', beschreibung: EUDI_KATEGORIE },
      { gruppe: 'sperren', beschreibung: SPERREN_KATEGORIE },
    ],
    // lit. c
    empfaenger: [
      'Hetzner Online GmbH, Nürnberg (EU) — Hosting und Objekt-Speicher, als Auftragsverarbeiter auf unsere Weisung.',
      'Push-Dienst deiner Plattform, nur für die Zustellung: Android über Firebase Cloud Messaging (Google Ireland Limited). Übertragen wird nur, was zum Zustellen nötig ist — nie ein Inhalt.',
      'Behörden und Gerichte auf eine rechtmäßige Anordnung: dann nennen wir Kennungen und ihre Verknüpfungen. Inhalte haben wir nicht und können sie nicht lesen.',
      'Sonst niemand. Kein Werbenetzwerk, kein Analyse-Dienst, kein Datenhandel.',
    ],
    // lit. d — siehe Regel 1 oben: verweisen statt wiederholen
    speicherdauer: 'Wie lange wir welche Kategorie halten, steht vollständig und je '
      + 'Kategorie unter https://aregoland.eu/konto-loeschen („Welche Server-Daten '
      + 'Aregoland überhaupt speichert"). Diese Auskunft wiederholt die Fristen '
      + 'bewusst NICHT: zwei Fassungen laufen mit der Zeit auseinander, und dann '
      + 'stimmte eine von beiden nicht mehr. Dort steht auch, was beim Löschen '
      + 'deines Kontos in welcher Reihenfolge passiert.',
    // lit. e
    deine_rechte: [
      'Auskunft (Art. 15) — diese Datei.',
      'Berichtigung (Art. 16) — Namen und Konto-Einstellungen änderst du direkt in der App.',
      'Löschung (Art. 17) — „Konto löschen" in der App; Anleitung unter https://aregoland.eu/konto-loeschen.',
      'Einschränkung der Verarbeitung (Art. 18).',
      'Datenübertragbarkeit (Art. 20) — diese Datei ist maschinenlesbar (JSON).',
      'Widerspruch (Art. 21).',
      'Für Berichtigung, Einschränkung und Widerspruch: support@aregoland.de.',
    ],
    // lit. f
    beschwerderecht: 'Du kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren '
      + '(Art. 77 DSGVO) — zuständig ist die Behörde deines Wohnorts oder die des '
      + 'Verantwortlichen. Wer das ist, steht unter https://aregoland.eu/datenschutz.',
    // lit. g
    herkunft: 'Alles hier stammt von dir selbst: du hast es eingegeben oder es ist '
      + 'entstanden, während du Aregoland benutzt hast (z. B. der Zeitpunkt deines '
      + 'letzten Kontakts). Wir kaufen keine Daten zu und holen nichts aus fremden '
      + 'Quellen. Eine Ausnahme, die dich betreffen kann: eine Sperre oder ein '
      + 'Haus-Bann wird von einem anderen Menschen gesetzt — dazu siehe die '
      + 'Kategorie „sperren".',
    // lit. h
    automatisierte_entscheidungen: [
      'Ein Profiling im Sinne der DSGVO findet nicht statt — wir bewerten dich nicht, sagen nichts über dich vorher und sortieren dich in keine Gruppe.',
      'Automatisch läuft aber zweierlei, und beides kann dich treffen: (1) Ein Konto ohne Lebenszeichen wird nach Ablauf der Frist automatisch gelöscht (Fristen unter https://aregoland.eu/konto-loeschen). (2) Bei wiederholten Sperren steigt die Dauer nach einer festen Stufenfolge.',
      'Beides folgt festen Regeln, keiner Bewertung deiner Person, und du kannst dich in beiden Fällen an support@aregoland.de wenden.',
    ],
  };
}

/**
 * Die Auskunft: `auskunft` trägt die Angaben nach Art. 15 Abs. 1, `daten` die
 * Zeilen je Gruppe, `eudi_anker` und `sperren` die zwei Kategorien, die als Text
 * statt als Werte dastehen.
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
    auskunft: baueArt15Auskunft(daten),
    eudi_anker: EUDI_KATEGORIE,
    sperren: SPERREN_KATEGORIE,
    daten,
  };
}
