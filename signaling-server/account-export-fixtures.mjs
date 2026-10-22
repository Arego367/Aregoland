import { randomBytes } from 'node:crypto';
// Deckblatt 1550d — Je exportierender Tabelle eine Fixture: die eigene Zeile MUSS
// in der Auskunft auftauchen, die eines FREMDEN Kontos darf es nicht.
//
// WOGEGEN DAS GEBAUT IST. Die Einordnungs-Prüfung
// (`account-export-scope-guard.mjs`) fragt nur, ob eine Tabelle und ihre Spalten
// EINGEORDNET sind. Ob die `wo`-Klausel dahinter wirklich die richtigen Zeilen
// liefert, sagt sie nicht — und eine falsche `wo` (falsche Spalte, `ctx.geraete`
// statt `ctx.haeuser`) bleibt dort still GRÜN: die Tabelle ist ja eingeordnet,
// die Spalten stimmen, es wirft nichts. Ohne eine einzige Zeile in der Tabelle
// bricht `holeZeilen` sogar vorher ab (`if (!params.length) return []`), die
// Abfrage liefe also nie. Folge wäre, dass die Daten eines Menschen schlicht aus
// seiner Art.-15-Auskunft fallen, ohne dass irgendwo etwas rot wird (R6).
//
// BEIDE RICHTUNGEN, und die zweite ist die schlimmere. Zu eng heißt: dem
// Menschen fehlen seine Daten. Zu weit heißt: in seiner Auskunft stehen die
// eines Fremden. Nur das PAAR fängt beide, darum legt jede Fixture zwei Zeilen
// an — eine für das eigene, eine für ein fremdes Konto — und der Prüflauf
// verlangt, dass die eigene auftaucht und die fremde nirgends.
//
// WIE EINE FIXTURE AUSSIEHT. `anlegen(db, k)` schreibt EINE Zeile, die dem
// Konto `k` gehört, und legt `k.marke` in eine EXPORTIERTE Spalte (`markeIn`
// sagt welche). Der Prüflauf sucht danach genau diese Marke:
//   * im eigenen Export → muss da sein,
//   * die Marke des Fremden → darf nirgends in der Antwort stehen.
// Die Marke trägt den Tabellennamen, damit ein Fehlschlag sofort sagt, welche
// `wo` daneben liegt. Sie liegt bewusst in einer exportierten Spalte: läge sie
// in einer `weggelassen`-Spalte, fehlte sie auch bei völlig richtiger `wo`.
//
// `k` trägt: `geraet` (device_id), `anker` (EUDI-Hash), `alId`, `haus`
// (space_id eines Hauses, dessen Gründer dieses Konto ist) und `marke`.
//
// WER NEU DAZUKOMMT. Eine neue exportierende Tabelle braucht hier einen
// Eintrag. Dass er DA ist, prüft `account-export-scope-guard.mjs` in Phase 0 —
// also im selben schnellen Lauf wie die Einordnung, statt erst in Phase 1b
// hinter ~117 Smokes. Sonst wäre die fehlende Fixture genau derselbe Stau wie
// die fehlende Einordnung, nur an einer neuen Stelle. Ob die Zeile dann
// wirklich herauskommt, misst der langsame Lauf
// (`account-export-scope.smoke.mjs`, Punkt 12).
//
// Eine Tabelle, die NICHT exportiert (`nur_kategorie`, `nicht_im_export`),
// braucht hier nichts: aus ihr kommt ohnehin keine Zeile.

/** Zeitstempel in der Form, die der Server überall schreibt. */
const jetzt = () => new Date().toISOString();

export const EXPORT_FIXTURES = {
  // ── Konto und Geräte ───────────────────────────────────────────────────
  user_auth: {
    markeIn: 'backup_s3_key',
    anlegen: (db, k) => db.prepare(`UPDATE user_auth SET backup_s3_key = ? WHERE device_id = ?`)
      .run(k.marke, k.geraet),
  },
  // 3409: no `device_name` any more — the mark sits in another exported text column.
  eudi_identity_link: {
    markeIn: 'attestation',
    anlegen: (db, k) => db.prepare(`UPDATE eudi_identity_link SET attestation = ? WHERE device_id = ?`)
      .run(k.marke, k.geraet),
  },
  // 597am: a browser extension as vault device of the account.
  vault_device: {
    markeIn: 'device_name',
    anlegen: (db, k) => db.prepare(`INSERT INTO vault_device
      (device_id, eudi_hash, device_name, public_key_jwk, added_by, created_at, last_seen_at)
      VALUES (?, ?, ?, '{}', ?, ?, ?)`).run('vault-' + k.marke, k.anker, k.marke, k.geraet, jetzt(), jetzt()),
  },
  push_tokens: {
    markeIn: 'token',
    anlegen: (db, k) => db.prepare(`INSERT INTO push_tokens
      (device_id, token, provider, updated_at) VALUES (?, ?, 'fcm', ?)`)
      .run(k.geraet, k.marke, Date.now()),
  },
  reminder_schedule: {
    markeIn: 'reminder_id',
    anlegen: (db, k) => db.prepare(`INSERT INTO reminder_schedule (device_id, reminder_id, fire_at)
      VALUES (?, ?, ?)`).run(k.geraet, k.marke, Date.now() + 3600_000),
  },
  reminder_sync_state: {
    // Die Tabelle hat außer device_id nur den Zeitstempel. SQLite legt einen
    // Text in einer INTEGER-Spalte als Text ab — die Marke reist also dort.
    markeIn: 'last_ts',
    anlegen: (db, k) => db.prepare(`INSERT OR REPLACE INTO reminder_sync_state (device_id, last_ts)
      VALUES (?, ?)`).run(k.geraet, k.marke),
  },
  device_revocation: {
    markeIn: 'signature',
    anlegen: (db, k) => db.prepare(`INSERT INTO device_revocation
      (target_device_id, issuer_device_id, action, issued_at, signature, created_at)
      VALUES (?, ?, 'revoke', ?, ?, ?)`).run(k.geraet, k.geraet, jetzt(), k.marke, jetzt()),
  },
  device_suspension: {
    markeIn: 'signature',
    anlegen: (db, k) => db.prepare(`INSERT INTO device_suspension
      (target_device_id, issuer_device_id, action, issued_at, proof_fingerprint, signature, created_at)
      VALUES (?, ?, 'suspend', ?, ?, ?, ?)`)
      .run(k.geraet, k.geraet, jetzt(), 'ab'.repeat(32), k.marke, jetzt()),
  },
  eudi_link_removed: {
    markeIn: 'device_id',
    // The removed device is no longer linked — found only through the anchor.
    anlegen: (db, k) => db.prepare(`INSERT INTO eudi_link_removed
      (eudi_hash, device_id, removed_at) VALUES (?, ?, ?)`).run(k.anker, k.marke, jetzt()),
  },
  founder_account_carry: {
    markeIn: 'device_id',
    // 3510cl: the removed device that still founds a house — through the anchor too.
    anlegen: (db, k) => db.prepare(`INSERT INTO founder_account_carry
      (device_id, eudi_hash, since) VALUES (?, ?, ?)`).run(k.marke, k.anker, jetzt()),
  },
  child_device_holds: {
    markeIn: 'device_name',
    // The waiting device is not the account's own `k.geraet` (that one is
    // linked) — a separate id, found only through the anchor.
    anlegen: (db, k) => db.prepare(`INSERT INTO child_device_holds
      (device_id, eudi_hash, requested_by, device_name, requested_at) VALUES (?, ?, ?, ?, ?)`)
      .run('hold-' + k.marke, k.anker, k.geraet, k.marke, jetzt()),
  },

  // ── AL-ID ──────────────────────────────────────────────────────────────
  // `al_id_registry` und `al_id_account_anchor` haben schon eine Zeile (sie
  // entsteht beim Anmelden) — die Marke wird darum hineingeschrieben, nicht
  // eine zweite Zeile daneben gelegt.
  al_id_registry: {
    markeIn: 'forced_word',
    // Anlegen ODER ergänzen: die Zeile entsteht am Verknüpfungs-Weg
    // (`assignAlIdIfAbsent`) und hängt am Gerät, das den Anker gerade angemeldet
    // hat — das muss nicht `k.geraet` sein. Ein blankes UPDATE träfe dann keine
    // Zeile, und der Lauf meldete eine falsche `wo`, wo nur die Fixture daneben
    // lag. Kein UNIQUE auf `al_id` (nur ein einfacher Index), zwei Geräte eines
    // Kontos dürfen dieselbe Nummer tragen.
    anlegen: (db, k) => db.prepare(`INSERT INTO al_id_registry
      (device_id, al_id, kind, seq, created_at, forced_word) VALUES (?, ?, 'person', 0, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET forced_word = excluded.forced_word`)
      .run(k.geraet, k.alId, jetzt(), k.marke),
  },
  al_id_account_anchor: {
    markeIn: 'forced_kind',
    anlegen: (db, k) => db.prepare(`UPDATE al_id_account_anchor SET forced_kind = ? WHERE eudi_hash = ?`)
      .run(k.marke, k.anker),
  },
  // 3301 (F2): a profile's AL-ID stands in the export of THAT profile's devices
  // only (the account's export leaves separated profiles out, 2.7.3).
  // `ausProfil`: the run checks this table in the export asked from `k.profil`.
  al_id_profile_anchor: {
    markeIn: 'forced_kind',
    ausProfil: true,
    anlegen: (db, k) => db.prepare(`INSERT INTO al_id_profile_anchor
      (profile_root, eudi_hash, al_id, seq, created_at, forced_kind) VALUES (?, ?, ?, 0, ?, ?)
      ON CONFLICT(profile_root) DO UPDATE SET forced_kind = excluded.forced_kind`)
      .run(k.profil, k.anker, `AL-P${k.profil.slice(-6)}`, jetzt(), k.marke),
  },
  support_tickets: {
    markeIn: 'reply_text',
    // 2729x — the ticket id is a random primary key; the mark goes into the
    // reply, an exported column.
    // 2912ab: owned by the sending device (`device_id`), the AL-ID is only the
    // one it was written under.
    anlegen: (db, k) => db.prepare(`INSERT INTO support_tickets (ticket, al_id, device_id, created_at, reply_text, answered_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(randomBytes(16).toString('hex'), k.alId, k.geraet, Date.now(), k.marke, Date.now()),
  },
  // 3375bk — the proof of a kept report; the fingerprint is its key, the mark goes there.
  report_proofs: {
    markeIn: 'fingerprint',
    anlegen: (db, k) => db.prepare(`INSERT INTO report_proofs (fingerprint, al_id, device_id, confirmed_at)
      VALUES (?, ?, ?, ?)`).run(k.marke, k.alId, k.geraet, Date.now()),
  },
  al_id_exemptions: {
    markeIn: 'note',
    anlegen: (db, k) => db.prepare(`INSERT INTO al_id_exemptions (al_id, note, created_at)
      VALUES (?, ?, ?)`).run(k.alId, k.marke, jetzt()),
  },
  al_id_vouchers: {
    markeIn: 'code',
    anlegen: (db, k) => db.prepare(`INSERT INTO al_id_vouchers (code, al_id, created_at)
      VALUES (?, ?, ?)`).run(k.marke, k.alId, jetzt()),
  },
  al_id_swap_orders: {
    markeIn: 'note',
    // `done_at` bleibt NULL: das ist der OFFENE Auftrag, den der Zweig über
    // `ctx.alIds` trifft. Den zweiten Weg (erledigt, über `forced_word`) misst
    // Punkt 11 des Smokes eigens.
    anlegen: (db, k) => db.prepare(`INSERT INTO al_id_swap_orders (al_id, note, created_at, done_at)
      VALUES (?, ?, ?, NULL)`).run(k.alId, k.marke, jetzt()),
  },

  // ── Häuser (Auswahl über den Gründer) ──────────────────────────────────
  public_spaces: {
    markeIn: 'beschreibung',
    anlegen: (db, k) => db.prepare(`UPDATE public_spaces SET beschreibung = ? WHERE space_id = ?`)
      .run(k.marke, k.haus),
  },
  space_subscriptions: {
    markeIn: 'pay_status',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_subscriptions
      (space_id, gruender_id, pay_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
      .run(k.haus, k.geraet, k.marke, jetzt(), jetzt()),
  },
  fsk_approved_spaces: {
    markeIn: 'fsk_stufen',
    anlegen: (db, k) => db.prepare(`INSERT INTO fsk_approved_spaces
      (space_id, freischaltcode, code_erstellt_am, code_gueltig_bis, letzter_heartbeat, gruender_id, fsk_stufen)
      VALUES (?, 'code', ?, ?, ?, ?, ?)`)
      .run(k.haus, jetzt(), jetzt(), jetzt(), k.geraet, k.marke),
  },
  space_url_requests: {
    markeIn: 'anmerkung',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_url_requests
      (space_id, gruender_id, slug_wish, impressum_name, impressum_address, impressum_contact,
       anmerkung, disclaimer_accepted_at, created_at, updated_at)
      VALUES (?, ?, ?, 'N', 'A', 'K', ?, ?, ?, ?)`)
      .run(k.haus, k.geraet, `wunsch-${k.geraet.slice(-6)}`, k.marke, jetzt(), jetzt(), jetzt()),
  },
  // 1617 Schritt D: der Antrag auf Gründer-Übertragung (Card 6.117).
  // Die Marke liegt im Ablehnungs-Grund — die einzige freie Textspalte, die
  // wirklich exportiert wird. `uebergabe_json` taugt dafür nicht: sie ist
  // bewusst weggelassen (unterschriebener Nachweis), eine Marke darin käme nie
  // in der Datei an und der Lauf wäre still grün, ohne etwas zu messen.
  space_founder_transfer_requests: {
    markeIn: 'rejection_reason',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_founder_transfer_requests
      (space_id, gruender_id, neuer_gruender_id, uebergabe_json, status, rejection_reason,
       founder_verified_at, created_at, updated_at)
      VALUES (?, ?, ?, '{}', 'rejected', ?, ?, ?, ?)`)
      .run(k.haus, k.geraet, `AC-FREMD-${k.geraet.slice(-6)}`, k.marke, jetzt(), jetzt(), jetzt()),
  },
  invite_registry: {
    markeIn: 'space_name',
    anlegen: (db, k) => db.prepare(`INSERT INTO invite_registry
      (short_code, space_id, space_name, founder_id, created_at, last_heartbeat)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(`einladung-${k.geraet.slice(-6)}`, k.haus, k.marke, k.geraet, jetzt(), jetzt()),
  },
  join_requests: {
    markeIn: 'user_name',
    anlegen: (db, k) => db.prepare(`INSERT INTO join_requests
      (user_id, user_name, space_id, gruender_id, erstellt_am) VALUES (?, ?, ?, ?, ?)`)
      .run(k.geraet, k.marke, k.haus, k.geraet, jetzt()),
  },
  space_node_pending_claims: {
    markeIn: 'proposed_label',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_node_pending_claims
      (token, public_key, proposed_label, announced_at, expires_at, claimed_at, claimed_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(`marke-${k.geraet.slice(-6)}`, `pk-${k.geraet.slice(-6)}`, k.marke, jetzt(), jetzt(), jetzt(), k.geraet),
  },
  space_nodes: {
    markeIn: 'label',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_nodes
      (id, space_id, public_key, label, registered_at, claimed_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(`knoten-${k.geraet.slice(-6)}`, k.haus, `nodepk-${k.geraet.slice(-6)}`, k.marke, jetzt(), k.geraet),
  },

  // ── Häuser (Auswahl über ctx.haeuser) ──────────────────────────────────
  // Diese hängen NICHT am Gerät, sondern am Haus. Genau hier läge der Fehler,
  // den `ctx.geraete` statt `ctx.haeuser` macht: die eigene Zeile fiele aus.
  space_founder_fsk: {
    markeIn: 'fsk_stufen',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_founder_fsk (space_id, fsk_stufen)
      VALUES (?, ?)`).run(k.haus, k.marke),
  },
  space_own_fsk: {
    markeIn: 'fsk_stufen',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_own_fsk (space_id, fsk_stufen, gesetzt_am)
      VALUES (?, ?, ?)`).run(k.haus, k.marke, jetzt()),
  },
  // 3400: our age-rating floor on a house, with our statement in `reason`.
  space_fsk_floor: {
    markeIn: 'reason',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_fsk_floor (space_id, level, from_level, set_at, category, reason, by_report)
      VALUES (?, 16, 6, ?, 'inappropriate', ?, 1)`).run(k.haus, jetzt(), k.marke),
  },
  public_space_urls: {
    markeIn: 'impressum_name',
    anlegen: (db, k) => db.prepare(`INSERT INTO public_space_urls
      (slug, space_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
      VALUES (?, ?, ?, ?, ?, 'A', 'K')`)
      .run(`kurz-${k.geraet.slice(-6)}`, k.haus, jetzt(), k.geraet, k.marke),
  },
  space_domains: {
    markeIn: 'token',
    anlegen: (db, k) => db.prepare(`INSERT INTO space_domains (domain, space_id, token, created_at)
      VALUES (?, ?, ?, ?)`).run(`adresse-${k.geraet.slice(-6)}.example`, k.haus, k.marke, jetzt()),
  },
  calendar_feed: {
    markeIn: 'title',
    anlegen: (db, k) => db.prepare(`INSERT INTO calendar_feed
      (space_id, post_id, title, event_date, updated_at) VALUES (?, ?, ?, '2026-01-01', ?)`)
      .run(k.haus, `termin-${k.geraet.slice(-6)}`, k.marke, jetzt()),
  },
  public_space_downloads: {
    markeIn: 'title',
    anlegen: (db, k) => db.prepare(`INSERT INTO public_space_downloads
      (space_id, entry_id, title, file_name, content_hash, updated_at) VALUES (?, ?, ?, 'd.bin', 'h', ?)`)
      .run(k.haus, `datei-${k.geraet.slice(-6)}`, k.marke, jetzt()),
  },
  public_space_site: {
    markeIn: 'payload_json',
    anlegen: (db, k) => db.prepare(`INSERT INTO public_space_site
      (space_id, block_id, enabled, payload_json, updated_at) VALUES (?, ?, 1, ?, ?)`)
      .run(k.haus, `block-${k.geraet.slice(-6)}`, k.marke, jetzt()),
  },

  // ── Lesekreise: Auswahl über eine JSON-Liste, eigener Lauf ─────────────
  space_channel_acl: {
    markeIn: 'channel_id',
    // Die Kennung steht in `reader_ids` als JSON-Liste. Das fremde Konto
    // bekommt seine eigene Zeile mit SEINER Kennung — läse der Vorfilter nur
    // per LIKE und ohne die echte Prüfung auf der geparsten Liste, fiele das
    // hier nicht auf; darum steht die Kennung des Fremden zusätzlich als
    // Textstück im Kanal-Namen des Fremden, nie im eigenen.
    anlegen: (db, k) => db.prepare(`INSERT INTO space_channel_acl
      (space_id, channel_id, reader_ids, version, updated_at) VALUES (?, ?, ?, 1, ?)`)
      .run(k.haus, k.marke, JSON.stringify([k.geraet]), jetzt()),
  },
};

/** Namen der Tabellen, für die eine Fixture hinterlegt ist. */
export function fixtureTabellen() {
  return Object.keys(EXPORT_FIXTURES);
}
