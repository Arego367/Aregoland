/**
 * 1301 — DIE EINE STELLE, an der steht, was ein Inbox-Zweig an ABSENDER-NACHWEIS
 * verlangt. Das Gegenstück zu `space-sync-admission.ts` (1536): dort wird für
 * EINEN Typ entschieden, hier für alle.
 *
 * DER BEFUND (gemessen, 1298 Schritt C). Der Inbox-Socket nimmt jeden Rahmen an,
 * den irgendwer in `inbox:<meine Geräte-ID>` hineinrelayt — der Relay-Raum steht
 * jedem offen, das ist die Bauform und bleibt es (**S2**: Vermittler, nie
 * Speicher; die eigene App braucht ihn, ein Kind holt darüber seine gehaltenen
 * Zustellungen bei den Verwaltern ab). Der Schutz gehört darum nach **S13** in
 * die Zweige — und dort fehlte er: 4 von 4 Angriffen einer ROHEN Verbindung ohne
 * jede Anmeldung gingen durch (Konto fern-löschen, FSK eines Kindes auf 18,
 * Kind von seinen Verwaltern lösen, Fremd-Haus einspielen).
 *
 * DIE WURZEL. Zweimal dasselbe Muster: „Zweig ohne jeden Absender-Check" und
 * „Entschlüsseln statt Absender prüfen". PWCv1/ECIES
 * (`src/app/lib/cross-owner-crypto.ts`) bindet den Umschlag allein an den
 * EMPFÄNGER; wer dessen öffentlichen Schlüssel kennt — und der ist
 * halb-öffentlich, er trägt die Geräte-ID —, baut ihn selbst.
 * ENTSCHLÜSSELN-KÖNNEN IST NICHT „DARF ANWEISEN" (**S13**, **S17**).
 *
 * WARUM EINE TABELLE UND NICHT 55 EINZELPRÜFUNGEN. Ein Zweig, der seinen Riegel
 * selbst mitbringt, ist genau so gut wie die Aufmerksamkeit dessen, der ihn
 * geschrieben hat — und die 55 Zweige dieses Listeners zeigen, wohin das führt.
 * Eine Tabelle beantwortet zwei Fragen, die verteilte Prüfungen nicht
 * beantworten können: „was verlangt Typ X?" ohne den Zweig zu lesen, und „gibt
 * es einen Zweig ohne Entscheidung?" überhaupt.
 *
 * EIN TYP OHNE EINTRAG LÄUFT NICHT (**S12**). `admitInboxMessage` weist alles
 * ab, was hier nicht steht — nicht erst der Prüflauf, sondern die Maschine
 * selbst. Wer einen `msg.type` dazuschreibt und den Eintrag vergisst, baut damit
 * kein stilles Tor, sondern einen Zweig, der gar nicht erst feuert. Das ist der
 * Unterschied zwischen verboten und unmöglich.
 *
 * STILL ABWEISEN (**S10**). Der Rückgabewert sagt nur diesem Gerät, was es tun
 * soll. Dem Absender geht nichts zurück — eine Absage wäre selbst eine Auskunft.
 *
 * WAS DIESE STELLE NICHT DECKT, damit niemand sie für die ganze Tür hält:
 *
 *  1. Die FEINE Frage „ist dieser beglaubigte Absender auch der RICHTIGE" —
 *     mein Verwalter, ein Mitglied dieses Hauses, ein Kontakt. Die hängt an
 *     Angaben, die nur der Zweig hat (`child_id`, `space_id`), und bleibt darum
 *     dort. Diese Tabelle sagt, DASS ein Nachweis verlangt ist, und hält die
 *     grobe Hälfte davon selbst.
 *
 * HIER STAND EINE ZWEITE TÜR, und sie ist zu: `installDesktopRelayHandler`
 * (`tauri-bridge.ts`) hängte einen ZWEITEN `message`-Zuhörer an denselben Socket
 * und lief an `handleMessage` vorbei — einziges Gate war `isTauri()`. Mit 1301o
 * ist er AUSGEBAUT (es gab keinen Sender mehr), nicht verriegelt. Der Hinweis
 * steht hier trotzdem: wer einen zweiten `addEventListener('message')` an diese
 * Leitung hängt, baut die Tür wieder auf, und diese Tabelle kann davon nichts
 * wissen.
 */

/**
 * Was ein Typ an Nachweis verlangt.
 *
 *  - `none`            Braucht ausdrücklich keinen. Die Begründung steht daneben,
 *                      damit die Entscheidung nachlesbar ist statt zu fehlen.
 *  - `branch-verifies` Der Zweig führt seine eigene, kryptographische Prüfung —
 *                      Signatur, Umschlag-Absender, lokaler Anker. `wo` nennt
 *                      sie, damit sie nachprüfbar ist.
 *  - `attested`        Verlangt eine vom Umschlag BEGLAUBIGTE Absender-Kennung.
 *                      Sie reist als Parameter von `handleMessage`, nie als Feld
 *                      im Rumpf (1536, **S17**) — wer über den Relay hereinkommt,
 *                      hat gar keine, und das heißt „zu", nicht „unbekannt".
 *  - `never`           Darf von der Leitung aus überhaupt nicht anlaufen. Kein
 *                      Nachweis macht das richtig; der Zweig gehört zugemacht.
 *  - `open`            Der Riegel ist noch nicht gebaut. `schritt` nennt, wer ihn
 *                      baut. Läuft durch — aber sichtbar und gezählt, statt
 *                      unbemerkt zu fehlen (**P14**).
 */
export type InboxProofKind = 'none' | 'branch-verifies' | 'attested' | 'never' | 'open';

export type InboxProofEntry = {
  kind: InboxProofKind;
  /** Warum dieser Typ genau diesen Nachweis braucht — ein Satz, kein Verweis. */
  why: string;
  /** Nur bei `branch-verifies`: wo die Prüfung steht. */
  where?: string;
  /** Nur bei `open`: welcher Schritt den Riegel baut. */
  step?: string;
};

/**
 * Jeder `msg.type`, den `use-inbox-listener.ts` behandelt, steht hier genau
 * einmal. Beide Richtungen hält `tests/inbox-sender-proof.smoke.mjs` fest: ein
 * Zweig ohne Eintrag ist rot, ein Eintrag ohne Zweig ebenso (eine Erlaubnis ohne
 * Treffer ist ein Nicht-Treffer, und ein Nicht-Treffer ist keine Messung).
 */
export const INBOX_SENDER_PROOF = {
  // ── Was heute schon trägt ────────────────────────────────────────────────
  space_sync: {
    kind: 'branch-verifies',
    why: 'Ein Sync ändert diesen Hausstand nur, wenn der beglaubigte Absender bei mir zu diesem Haus gehört; der Erstbezug hängt an meiner eigenen Beitritts-Absicht oder daran, dass mein Konto schon Mitglied ist.',
    where: 'admitSpaceSync (space-sync-admission.ts, 1536) — ganz oben im Zweig, vor jeder Krypto und vor jedem Schreiben',
  },
  space_sync_enc: {
    kind: 'branch-verifies',
    why: 'Der libsignal-Umschlag lässt sich nur mit passender 1:1-Sitzung öffnen; seine Absender-Kennung ist damit nicht fälschbar und reist als `auth` in die inneren Zweige weiter.',
    where: 'decryptSpaceSync + encSender (use-inbox-listener.ts, 524ca/1213)',
  },
  join_response: {
    kind: 'branch-verifies',
    why: 'Eine Zusage zählt nur, wenn dieses Gerät selbst gefragt hat — der Beleg ist die eigene offene Anfrage, nicht etwas Mitgereistes.',
    where: 'loadPendingRequests/hasSpaceJoinWish (1157/1211); geschärft in 1297',
  },

  // ── Noch offen: die Zweig-für-Zweig-Arbeit der Schritte B bis E und I ────
  // Jeder Eintrag hier nennt den Schritt, der ihn baut. Die Liste ist im
  // Prüflauf eingefroren: sie darf schrumpfen, aber nicht wachsen.
  auth_ok: {
    kind: 'branch-verifies',
    why: 'Die zwei Teilwege, die eine Aussage aus dem Rumpf nahmen — Stufe und AL-ID —, holen sie jetzt über den zweiten Kanal; der Rest des Zweigs trug schon vorher.',
    where: 'askAccountTruth (account-truth.ts, 1301b) für Stufe und AL-ID; der 834-Anker für is_child/guardians; isKeySelfCertifying für die family_contacts-Schlüssel',
  },
  auth_error: {
    kind: 'branch-verifies',
    why: 'Der Lösch-Weg löst nichts mehr aus, sondern fragt den Server mit Eigentümer-Nachweis; jede Unsicherheit lässt alles, wie es ist.',
    where: 'bestaetigeKontoEnde -> askAccountTruth (410) in use-inbox-listener.ts, 1301b',
  },
  account_deleted: {
    kind: 'branch-verifies',
    why: 'Derselbe Weg wie beim Lösch-Fehler: ein Gerät löscht sich nie auf Zuruf von außen (Aras, 1131q), sondern auf seine eigene nachgewiesene Feststellung.',
    where: 'bestaetigeKontoEnde -> askAccountTruth (410) in use-inbox-listener.ts, 1301b',
  },
  account_fsk_synced: {
    kind: 'branch-verifies',
    why: 'Der Rahmen ist nur noch ein Weckruf; die Stufe kommt aus der nachgewiesenen /whoami-Antwort, self_set bleibt allein die Weiche zwischen heben und senken.',
    where: 'askAccountTruth (account-truth.ts, 1301b), angewandt über applyAccountFsk bzw. applySelfChosenFsk',
  },
  child_detached: {
    kind: 'branch-verifies',
    why: 'Die Lösung ist beim Server eine Folge der Stufe 18, keine Anweisung — also wird die Stufe nachgefragt: die eigene mit Eigentümer-Nachweis, die des Kindes aus der unsensiblen Basis-Antwort.',
    where: 'askAccountTruth bzw. askFskOf (account-truth.ts, 1301b), Riegel vor child.handleChildDetached',
  },

  space_grace_expired: {
    kind: 'branch-verifies',
    why: 'Der Rahmen ist nur ein Weckruf; gelöscht wird erst, wenn der Server über den zweiten Kanal bestätigt, dass dieses Gerät in diesem Haus keinen Stand mehr hat.',
    where: 'askSpaceStanding (space-truth.ts, 1301d) — nur ein eindeutiges Gone räumt etwas weg, Unsicherheit nie',
  },
  space_founder_gone: {
    kind: 'branch-verifies',
    why: 'Standzeit und Datum kommen aus der nachgewiesenen Abo-Antwort, nicht aus dem Rahmen; steht dort keine Frist, wird die Marke weggenommen statt gesetzt.',
    where: 'askSpaceStanding (space-truth.ts, 1301d) vor markFounderGone/clearFounderGone',
  },
  space_founder_transfer: {
    kind: 'none',
    why: 'Der Zweig glaubt dem Rahmen nichts: er löst allein einen Neu-Abruf beim Server aus (der Empfänger im Haus-Bildschirm liest msg.status gar nicht, er zählt nur seinen Reload-Tick hoch). Ein gefälschter Rahmen kostet eine Anfrage und zeigt danach die Server-Wahrheit.',
  },
  sym_pairing: {
    kind: 'open',
    why: 'Der fehlende Nachweis ist, dass der Absender meinen Code eingelesen hat — und der liegt beim Server: der Kurzcode wird dort vergeben und dort einmalig eingelöst, das Gerät führt darüber keine Marke. Braucht den Server oder eine Produkt-Entscheidung (1301q).',
    step: '1301q',
  },
  contact_reverse: {
    kind: 'open',
    why: 'Dieselbe Lücke auf dem Familien-Weg; Kinder halten über isChildLocked, Erwachsene nicht. Hängt am selben Code-Einlöse-Nachweis wie sym_pairing (1301q).',
    step: '1301q',
  },
  presence_update: {
    kind: 'none',
    why: 'Der Stempel der Verlust-Sperre ist nach handleOpen gewandert (1301d) — was bleibt, glaubt dem Rahmen nichts: Schlüssel werden nur selbst-zertifizierend gelernt, die Widerruf- und Stilllegungs-Prüfung holt ihre Wahrheit selbst, und der Rest stößt die EIGENE Outbox an ein Ziel an, an das wir ohnehin senden wollten.',
  },
  child_profile_updated: {
    kind: 'open',
    why: 'Der Rahmen wird VOM SERVER gebaut (server.js:24451/24464, Namen im Klartext) — eine Absender-Unterschrift kann daran niemand hängen, solange der Server ihn erzeugt (1301q).',
    step: '1301q',
  },
  child_profile_sync: {
    kind: 'open',
    why: 'Der Klartext-Rückfall ist weg (1301d) — er brauchte gar keinen Schlüssel. Der verschlossene Weg bleibt PWCv1, und Entschlüsseln-Können ist kein Absender-Nachweis; es fehlt die Unterschrift, die der server-gebaute Relay-Zweig nicht mitbringt (1301q).',
    step: '1301q',
  },
  child_profile_self_edit: {
    kind: 'open',
    why: 'Auch hier baut der Server den Rahmen mit (server.js:9805, beim AL-ID-Wechsel) — dieselbe Lage wie bei child_profile_updated (1301q).',
    step: '1301q',
  },

  child_settings_update: {
    kind: 'branch-verifies',
    why: 'Übernommen wird erst nach geprüfter Verwalter-Unterschrift: die Kennung muss in den eigenen Verwaltern stehen, der Schlüssel sich auflösen, die Unterschrift über Kind, Kategorie und Zeit aufgehen, der Stand frisch sein.',
    where: 'admitGuardianSetting (guardian-setting-admission.ts, 1301i) — vor uebernimmEinstellung in use-child-actions.ts; der WERT ist dabei nicht mitsigniert, siehe Modul-Kopf',
  },

  al_id_changed: { kind: 'open', why: 'Behauptet eine neue AL-ID des eigenen Kontos.', step: '1301e' },
  cloud_device_mode_changed: { kind: 'open', why: 'Behauptet eine geänderte Wolke-Betriebsart.', step: '1301e' },
  device_add_anchor_ack: { kind: 'open', why: 'Behauptet, ein Geräte-Anker sei angekommen.', step: '1301e' },
  nest_pair_anchor_ack: { kind: 'open', why: 'Dasselbe für die Nest-Kopplung.', step: '1301e' },
  space_url_status: { kind: 'open', why: 'Behauptet einen Zustand der Haus-Adresse.', step: '1301e' },
  child_action_request: { kind: 'open', why: 'Spooft den Verwalter-Prompt — eine Aufforderung, die der Mensch als echt liest.', step: '1301e' },
  child_action_response: { kind: 'open', why: 'Spooft die Antwort darauf.', step: '1301e' },
  child_fsk_upgraded: { kind: 'open', why: 'Behauptet eine erhöhte Stufe des Kindes.', step: '1301e' },
  child_unlinked: { kind: 'open', why: 'Behauptet die Lösung einer Verwalter-Bindung.', step: '1301e' },
  child_linked: { kind: 'open', why: 'Behauptet eine neue Bindung und verrät dabei zusätzlich den eigenen Share.', step: '1301e' },
  contact_share: { kind: 'open', why: 'Behauptet eine Kontakt-Empfehlung eines Kontakts.', step: '1301e' },
  join_request: { kind: 'open', why: 'Nur der Anzeige-Teil; das Handeln dahinter ist über respondJoinRequest bereits server-signatur-gated.', step: '1301e' },
  space_node_registered: { kind: 'open', why: 'Behauptet einen neuen Haus-Knoten.', step: '1301e' },
  space_node_revoked: { kind: 'open', why: 'Behauptet den Entzug eines Haus-Knotens.', step: '1301e' },

  // ── Noch nicht eingeordnet: in 1298 nicht gemessen, hier nicht geraten ───
  // A17 — ableiten ja, raten nie. Ein Eintrag, den niemand geprüft hat, bekommt
  // keinen Nachweis-Anspruch, sondern den Schritt, der ihn prüft.
  device_revoked: { kind: 'open', why: 'Stößt laut 1298 nur die eigene signierte Prüfung an — zu bestätigen, dann auf `none` zu setzen.', step: '1301e' },
  device_suspended: { kind: 'open', why: 'Stoesst maybeCheckSuspension({force:true}) an — die Sperr-Pruefung laeuft danach eigenstaendig; ob sie ihren eigenen Nachweis mitbringt, ist zu belegen.', step: '1301e' },
  device_add_anchor: { kind: 'open', why: 'Trägt ein `sealed` — die Prüfung ist zu belegen, nicht anzunehmen.', step: '1301e' },
  space_sender_key_share: { kind: 'open', why: 'Uebergibt msg.payload an handleIncomingSenderKeyShare — einen Gruppen-Sendeschluessel fuer ein Haus, aus dem Rumpf genommen.', step: '1301e' },
  space_sync_request: { kind: 'open', why: 'Nicht gemessen; die Server-Seite derselben Tür läuft an 1294.', step: '1301e' },
  child_link_request: { kind: 'open', why: 'Fuehrt auf acceptIncomingChildLinkRequest — der Anfang einer Verwalter-Bindung, gebaut aus dem rohen Rumpf.', step: '1301e' },
  child_link_declined: { kind: 'open', why: 'Fuehrt auf verifyChildLinkDecline und markiert die eigene offene Bindung als abgelehnt; die Pruefung im Namen ist zu belegen, nicht anzunehmen.', step: '1301e' },
  child_link_consent_request: { kind: 'open', why: 'Fuehrt auf acceptIncomingConsentRequest — die Zweit-Zustimmung eines Mit-Verwalters, gebaut aus dem rohen Rumpf.', step: '1301e' },
  child_link_consent: { kind: 'open', why: 'Fuehrt auf applyIncomingChildLinkConsent und schliesst damit eine Verwalter-Bindung ab.', step: '1301e' },
  child_link_consent_declined: { kind: 'open', why: 'Fuehrt auf applyIncomingChildLinkConsentDecline und beendet damit eine offene Bindung.', step: '1301e' },
  child_contact_approved: { kind: 'open', why: 'Trägt laut 1298 eine Signatur-Prüfung — zu belegen.', step: '1301e' },
  child_contact_revoked: { kind: 'open', why: 'Fuehrt auf child.handleChildContactRevoked — entzieht dem Kind einen Kontakt; laut 1298 mit Signatur-Pruefung, was zu belegen ist.', step: '1301e' },
  child_contact_revoked_ack: { kind: 'open', why: 'Quittiert einen Kontakt-Entzug beim Verwalter und raeumt dort den Merker ab.', step: '1301e' },
  child_pull_contact_revokes: { kind: 'open', why: 'Weg der eigenen App (Kind holt bei den Verwaltern ab) — der Riegel darf ihn nicht ersticken.', step: '1301e' },
  child_pull_guardian_settings: { kind: 'open', why: 'Laesst den Verwalter seine gehaltenen Zustellungen an dieses Kind ausliefern (flushGuardianDeliveries) — ein Weg der eigenen App, den der Riegel nicht ersticken darf.', step: '1301e' },
  guardian_delivery_ack: { kind: 'open', why: 'Quittiert eine ausgelieferte Verwalter-Zustellung; die Quittung raeumt sie beim Verwalter ab — dieselbe Kette, dieselbe Vorsicht.', step: '1301e' },
  child_calendar_sub_approved: { kind: 'open', why: 'Fuehrt auf child.handleChildCalendarSubApproved — gibt dem Kind ein Kalender-Abo frei.', step: '1301e' },
  child_space_join_approved: { kind: 'open', why: 'Nicht gemessen; setzt die Marke, an der join_response hängt.', step: '1301e' },
  child_guardian_relay: { kind: 'open', why: 'Der verschlossene Kind-zu-Verwalter-Trichter; was drin steht, sagt erst der geöffnete Umschlag.', step: '1301e' },
  guardian_audit_note: { kind: 'open', why: 'Fuehrt auf child.handleGuardianAuditNote und schreibt damit in das Protokoll, aus dem der Verwalter seine Lage liest.', step: '1301e' },
  guardian_audit_rebind: { kind: 'open', why: 'Fuehrt auf child.handleGuardianAuditRebind und haengt Protokoll-Eintraege an andere Verwalter um.', step: '1301e' },
  contact_removed: { kind: 'open', why: 'Fuehrt auf handleContactRemovedByPeer — entfernt einen Kontakt samt Paar-Raum, allein auf die Geraete-Kennung aus dem Rumpf hin.', step: '1301e' },
  contact_request: { kind: 'open', why: 'Nicht gemessen; hängt am selben Weg wie sym_pairing.', step: '1301e' },
} as const satisfies Record<string, InboxProofEntry>;

/** Die Typen, die der Listener behandelt — abgeleitet, nicht zweitgeschrieben. */
export type InboxMessageType = keyof typeof INBOX_SENDER_PROOF;

export type InboxAdmission = {
  /** Darf der Zweig anlaufen? */
  pass: boolean;
  /** Warum nicht — nur fürs Protokoll dieses Geräts, nie für den Absender (S10). */
  reason: 'ok' | 'no-entry' | 'never-from-wire' | 'no-attested-sender';
};

/**
 * Der Riegel selbst. Läuft ganz oben in `handleMessage`, vor dem ersten Zweig.
 *
 * `auth` ist die vom Umschlag beglaubigte Absender-Kennung und reist bewusst
 * AUSSERHALB der Nachricht (1536): ein Feld im Rumpf wäre kein Nachweis, sondern
 * eine Behauptung (**S17**).
 */
export function admitInboxMessage(
  type: unknown,
  auth?: { senderDeviceId?: string } | null,
): InboxAdmission {
  if (typeof type !== 'string') return { pass: false, reason: 'no-entry' };
  return admitByProof(
    (INBOX_SENDER_PROOF as Record<string, InboxProofEntry | undefined>)[type],
    auth,
  );
}

/**
 * Dieselbe Entscheidung, aber gegen einen MITGEGEBENEN Eintrag statt gegen die
 * Tabelle. Getrennt, damit der Pruefstand jede Nachweis-Art messen kann, auch
 * wenn gerade kein Typ auf ihr steht: eine Schleife ueber die Tabelle ist still
 * gruen, solange die Tabelle die Art nicht fuehrt — sie prueft dann nichts und
 * sieht dabei aus wie eine Pruefung.
 */
export function admitByProof(
  entry: InboxProofEntry | undefined,
  auth?: { senderDeviceId?: string } | null,
): InboxAdmission {
  if (!entry) return { pass: false, reason: 'no-entry' };
  if (entry.kind === 'never') return { pass: false, reason: 'never-from-wire' };
  if (entry.kind === 'attested') {
    const sender = typeof auth?.senderDeviceId === 'string' ? auth.senderDeviceId : '';
    if (!sender) return { pass: false, reason: 'no-attested-sender' };
  }
  return { pass: true, reason: 'ok' };
}
