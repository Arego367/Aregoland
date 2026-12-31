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
 *                      Signatur, Umschlag-Absender, nachgewiesene Server-Antwort.
 *                      `where` nennt sie, damit sie nachprüfbar ist.
 *  - `local-anchor`    Der Zweig prüft gegen eine LOKALE Liste, die von der
 *                      Leitung aus nicht beschreibbar ist — die eigenen
 *                      Verwalter, die eigenen Kinder, die eigene Kontaktliste,
 *                      der eigene Hausstand. Das BEWEIST DEN ABSENDER NICHT und
 *                      soll auch nicht so gelesen werden; es nimmt ihm die freie
 *                      Wahl des Betreffs. Wer etwas über mein Kind behaupten
 *                      will, muss ein echtes Kind von mir treffen. Eigene Art
 *                      statt `branch-verifies`, damit der Unterschied dasteht
 *                      und niemand die schwächere Prüfung für die stärkere hält.
 *  - `attested`        Verlangt eine vom Umschlag BEGLAUBIGTE Absender-Kennung.
 *                      Sie reist als Parameter von `handleMessage`, nie als Feld
 *                      im Rumpf (1536, **S17**) — wer über den Relay hereinkommt,
 *                      hat gar keine, und das heißt „zu", nicht „unbekannt".
 *  - `server-attested` Der Rahmen gilt nur als Wort des SERVERS: er muss die
 *                      Beglaubigung tragen, die nur der Server für genau diese
 *                      Verbindung rechnen kann (`server-frame-proof.ts`, 1859).
 *                      Ein hineinrelayter Rahmen trägt sie nie. Das beweist,
 *                      dass der Server geprüft hat, was er vor dem Bau prüft —
 *                      `where` nennt diese Prüfung und die feine Frage, die der
 *                      Zweig danach noch selbst stellt. Kein Schutz gegen einen
 *                      übernommenen Server (**S9**).
 *  - `never`           Darf von der Leitung aus überhaupt nicht anlaufen. Kein
 *                      Nachweis macht das richtig; der Zweig gehört zugemacht.
 *  - `open`            Der Riegel ist noch nicht gebaut. `schritt` nennt, wer ihn
 *                      baut. Läuft durch — aber sichtbar und gezählt, statt
 *                      unbemerkt zu fehlen (**P14**).
 */
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { logDiag } from "@/app/lib/diagnostics";

export type InboxProofKind = 'none' | 'branch-verifies' | 'local-anchor' | 'attested' | 'server-attested' | 'never' | 'open';

export type InboxProofEntry = {
  kind: InboxProofKind;
  /** Warum dieser Typ genau diesen Nachweis braucht — ein Satz, kein Verweis. */
  why: string;
  /** Bei `branch-verifies`, `local-anchor` und `server-attested`: wo die Prüfung steht. */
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
/*
 * 4454bh: which kind of proof each type needs — and the bolt — are the core's
 * (card 0 part `delivery`, `transport::delivery::inbox_proof`). Here stands,
 * per type, WHY it needs that proof and WHERE the check is: the sentences, not
 * the rule. `inboxSenderProof()` lays both together for whoever reads the
 * table (the check run); a type here without a row in the core (or the other
 * way round) is red there.
 */
export const INBOX_PROOF_WHY = {
  // ── Was heute schon trägt ────────────────────────────────────────────────
  space_sync: {
    why: 'Ein Sync ändert diesen Hausstand nur, wenn der beglaubigte Absender bei mir zu diesem Haus gehört; der Erstbezug hängt an meiner eigenen Beitritts-Absicht oder daran, dass mein Konto schon Mitglied ist.',
    where: 'admitSpaceSync (space-sync-admission.ts, 1536) — ganz oben im Zweig, vor jeder Krypto und vor jedem Schreiben',
  },
  space_sync_enc: {
    why: 'Der Olm-Umschlag lässt sich nur mit passender 1:1-Sitzung öffnen; seine Absender-Kennung ist damit nicht fälschbar und reist als `auth` in die inneren Zweige weiter.',
    where: 'decryptSpaceSync + encSender (use-inbox-listener.ts, 524ca/1213)',
  },
  join_response: {
    why: 'Der Rahmen ist nur ein Weckruf (1297): er löst einen signierten Abruf des eigenen Anfrage-Stands aus, und angewendet wird allein, was der Server dort herausgibt (applyServerJoinResponse) — und auch das nur mit eigener Marke (1157). Ein gefälschter Rahmen kostet höchstens einen Abruf und setzt weder Gründer noch Namen, noch fällt eine Marke.',
  },

  // ── Branch by branch (steps B to E and I) — all classified by now ────────
  // These entries were `open` when the bolt was built (1301a); each has since
  // got its real kind, and no entry is `open` any more. The test still freezes
  // the open list: it may shrink, never grow.
  auth_ok: {
    why: 'Die drei Teilwege, die eine Aussage aus dem Rumpf nahmen — Stufe, AL-ID und der Zwangstausch-Grund —, holen sie jetzt über den zweiten Kanal. Alles andere (is_child, guardians, linked_children, session_token, family_contacts) gilt nur als ANTWORT auf das eigene auth dieser Leitung: genau ein auth_ok je gesendetem auth, und der Server nimmt den Inbox-Platz im selben Schritt, in dem er antwortet — ein hineinrelaytes auth_ok kommt immer danach und findet den Platz verbraucht (2943). Der Server weist den Typ auf dem Relay zusätzlich ab.',
    where: 'authAnswerOpen in use-inbox-listener.ts (2943 C1); askAccountTruth (account-truth.ts, 1301b; Zwangstausch-Grund seit 2941h) für Stufe, AL-ID und al_id_forced; der 834-Anker für is_child/guardians; isKeySelfCertifying für die family_contacts-Schlüssel',
  },
  // 3301 (F6): the answer to a further identity's proof on this line.
  auth_identity_ok: {
    why: 'Gilt nur als ANTWORT auf ein auth_identity, das genau diese Leitung für genau diese Kennung geschickt hat und noch erwartet; alles andere wird verworfen. Der Server weist den Typ auf dem Relay zusätzlich ab (RELAY_SERVER_ONLY_TYPES).',
    where: 'routeIdentityFrame (identities/inbox-identities.ts), erwartete Antworten je Leitung',
  },
  auth_identity_error: {
    why: 'Wie auth_identity_ok: nur die erwartete Antwort dieser Leitung zählt, und sie ändert nichts außer dem Erwartungs-Eintrag.',
    where: 'routeIdentityFrame (identities/inbox-identities.ts)',
  },
  auth_error: {
    why: 'Der Lösch-Weg löst nichts mehr aus, sondern fragt den Server mit Eigentümer-Nachweis; jede Unsicherheit lässt alles, wie es ist.',
    where: 'bestaetigeKontoEnde -> askAccountTruth (410) in use-inbox-listener.ts, 1301b',
  },
  account_deleted: {
    why: 'Derselbe Weg wie beim Lösch-Fehler: ein Gerät löscht sich nie auf Zuruf von außen (Aras, 1131q), sondern auf seine eigene nachgewiesene Feststellung.',
    where: 'bestaetigeKontoEnde -> askAccountTruth (410) in use-inbox-listener.ts, 1301b',
  },
  account_fsk_synced: {
    why: 'Der Rahmen ist nur noch ein Weckruf; die Stufe kommt aus der nachgewiesenen /whoami-Antwort, self_set bleibt allein die Weiche zwischen heben und senken.',
    where: 'askAccountTruth (account-truth.ts, 1301b), angewandt über applySyncedAccountFsk (fsk.ts; gleiche Stufe → kein neues Etikett, 2941h)',
  },
  child_detached: {
    why: 'Die Lösung ist beim Server eine Folge der Stufe 18, keine Anweisung — das Kind fragt seine eigene Stufe nach, der Verwalter sein eigenes Konto, ob das Kind dort noch steht (1276). Beides mit Eigentümer-Nachweis.',
    where: 'askAccountTruth bzw. askChildStillLinked (account-truth.ts, 1301b/1276), Riegel vor child.handleChildDetached',
  },

  space_grace_expired: {
    why: 'Der Rahmen ist nur ein Weckruf; gelöscht wird erst, wenn der Server über den zweiten Kanal bestätigt, dass dieses Gerät in diesem Haus keinen Stand mehr hat.',
    where: 'askSpaceStanding (space-truth.ts, 1301d) — nur ein eindeutiges Gone räumt etwas weg, Unsicherheit nie',
  },
  space_founder_gone: {
    why: 'Standzeit und Datum kommen aus der nachgewiesenen Abo-Antwort, nicht aus dem Rahmen; steht dort keine Frist, wird die Marke weggenommen statt gesetzt.',
    where: 'askSpaceStanding (space-truth.ts, 1301d) vor markFounderGone/clearFounderGone',
  },
  space_founder_transfer: {
    why: 'Der Zweig glaubt dem Rahmen nichts: er löst allein einen Neu-Abruf beim Server aus (der Empfänger im Haus-Bildschirm liest msg.status gar nicht, er zählt nur seinen Reload-Tick hoch). Ein gefälschter Rahmen kostet eine Anfrage und zeigt danach die Server-Wahrheit.',
  },
  sym_pairing: {
    why: 'Macht den Absender sofort zum gegenseitigen Kontakt samt Paar-Raum. Der Server beglaubigt nur, dass die Unterschrift des Absenders aufging — das kann jeder für seine eigene Kennung. Verbunden wird darum erst, wenn der Absender das Geheimnis eines meiner Kurzcodes beweist oder ich genau ihn angefragt habe; ohne beides wird höchstens eine Anfrage daraus, und nur, wenn der Server sagt, dass eine Anfrage durchkäme.',
    where: '/sym-pairing baut den Rahmen nach geprüfter Absender-Unterschrift; im Zweig judgePairing (pairing-offers.ts, 1859a), sonst showContactRequest nur mit request_allowed',
  },
  contact_reverse: {
    why: 'Die Familien-Übergabe der eigenen Karte nach einer Verwalter-Verknüpfung. Der Server baut den Rahmen nur für ein Paar, das er als Verwalter und Kind kennt, und nur mit der Karte des nachgewiesenen Absenders selbst. Die Form ohne Familie hat keinen Absender mehr und wird verworfen.',
    where: 'WS-Zweig contact_reverse in server.js (isGuardianMatch in beide Richtungen, Karte == Sitzung, 1859a); im Zweig msg.family, beim gelockten Kind zusätzlich getVerwalter()',
  },
  presence_update: {
    why: 'Der Stempel der Verlust-Sperre ist nach handleOpen gewandert (1301d) — was bleibt, glaubt dem Rahmen nichts: Schlüssel werden nur selbst-zertifizierend gelernt, die Widerruf- und Stilllegungs-Prüfung holt ihre Wahrheit selbst, und der Rest stößt die EIGENE Outbox an ein Ziel an, an das wir ohnehin senden wollten.',
  },
  child_profile_sync: {
    why: 'Schreibt dem Kind Namen, Status und Adressen ins eigene Profil. PWCv1 ist Verschwiegenheit, kein Absender-Nachweis — darum zählt nur der Rahmen, den der Server nach geprüfter Verwalter-Beziehung einer nachgewiesenen Sitzung baut. Auch die gehaltene Zustellung der Verwalter-Outbox geht diesen Weg statt über den offenen Relay.',
    where: 'WS-Zweig child_profile_sync in server.js (auth_owner + isGuardianMatch, 1859a); sendChildProfileSyncViaServer (guardian-delivery-outbox.ts); im Zweig isMe und die FSK-12-Grenze',
  },
  child_profile_self_edit: {
    why: 'Meldet nur noch die neue AL-ID eines Kindes (der Rahmen, den allein der Server beim AL-ID-Wechsel baut — eine Unterschrift des Kindes kann an ihn niemand hängen, also zählt die Beglaubigung). Der Spitzname des Kindes (unter FSK 12) reist seit 2941 nicht mehr in diesem Rahmen, sondern verschlossen in der Kind-zu-Verwalter-Bridge; Profil-Felder in einem Klartext-Rahmen werden vom Verwalter nicht mehr übernommen.',
    where: 'notifyGuardiansOfAlIdChange in server.js (1859a); im Zweig isMyChild und nur der AL-ID-Teil. Die Bridge-Form: handleChildProfileEditSealed (use-child-actions.ts), Kind-Liste als Anker wie bei den übrigen Bridge-Sorten',
  },

  child_settings_update: {
    why: 'Übernommen wird erst nach geprüfter Verwalter-Unterschrift: die Kennung muss in den eigenen Verwaltern stehen, der Schlüssel sich auflösen, die Unterschrift über Kind, Kategorie, Zeit und den Wert (Umschlag und Stufe) aufgehen, der Stand frisch sein.',
    where: 'admitGuardianSetting (guardian-setting-admission.ts, 1301i, Wert seit 1855) — vor uebernimmEinstellung in use-child-actions.ts, mit demselben Umschlag',
  },

  al_id_changed: {
    why: 'Die eigene AL-ID kommt aus der nachgewiesenen /whoami-Antwort, nicht aus dem Rahmen — sonst schiebt ein Fremder sie ins eigene Profil und in den QR-Code.',
    where: 'askAccountTruth (account-truth.ts) im Zweig, wie der gleichlautende Teilweg im auth_ok (1301b)',
  },
  pair_knock: {
    why: 'Öffnet für einen Moment den Paar-Raum mit `peer` (2826m). Nur der Server darf das sagen: er klopft erst, wenn der unterschriebene Weckruf dieses Absenders kommt und er wirklich allein im Raum sitzt, nie über eine Sperre. Über den Relay könnte jeder dieses Gerät beliebige Räume öffnen lassen. Was im Raum ankommt, entscheidet danach der Riegel des Kanals wie für jedes Paket.',
    where: 'knockPairRoom in server.js (attest); answerPairKnock (pair-knock.ts): isBlocked, Deckel PAIR_KNOCK_MAX_OPEN, Schließen nach PAIR_KNOCK_HOLD_MS',
  },
  support_reply: {
    why: 'Reiner Weckruf (2729x): der Zweig liest vom Rahmen nichts, er holt die Antworten mit der eigenen Sitzung dieses Geräts ab. Ein gefälschter Rahmen kostet eine Anfrage; kommt keine neue Antwort zurück, erscheint auch nichts.',
  },
  public_wish_news: {
    why: 'Reiner Weckruf (7240): der Zweig liest vom Rahmen nichts, er fragt mit der eigenen Sitzung nach Neuem bei den Wünschen an Aregoland. Ein gefälschter Rahmen kostet eine Anfrage und zeigt nichts.',
  },
  cloud_device_mode_changed: {
    why: 'Reiner Weckruf: der Empfänger (CloudDeviceBackupTab) hängt ein refresh() an das Ereignis und liest das detail gar nicht. Seit 1301e reist darum kein Wert mehr mit; ein gefälschter Rahmen kostet eine Anfrage und zeigt danach die Server-Wahrheit.',
  },
  device_add_anchor_ack: {
    why: 'Die Bestaetigung muss beweisen, dass sie vom Zielgeraet kommt: HMAC mit der Zahl, die nur im versiegelten Anker stand (1301u). Seit 1301aq ohne Uebergang — fehlt der Beweis oder passt er zu keiner hier gemerkten Zahl, meldet der Warter keinen Erfolg. Seit 1989s/1989y traegt derselbe Rahmen eine ZWEITE Aussage — unter welcher Kennung das Geraet dem Konto wirklich beigetreten ist —, und die haengt an ZWEI weiteren Urteilen: ein eigener HMAC ueber dieselbe Zahl (das QR-Geraet nennt sie) und eine Unterschrift mit dem genannten Schluessel selbst (die Kennung gehoert dem, der sie nennt). Geht eines davon nicht auf, gilt die Kopplung trotzdem — nur eingetragen wird nichts.',
    where: 'judgeAck (pairing-ack-proof.ts) in waitForAccountAnchorAck; judgeJoinedId + joinedKeyProofData in beitretendesGeraetMerken (beide device-pairing.ts)',
  },
  nest_pair_anchor_ack: {
    why: 'Dasselbe fuer den Nest-Knoten (nestAckProof in daemon/nest/account-crypto.js). Seit 6264 traegt der Rahmen auch die Heimnetz-Adresse des Nests (`addr`), verschlossen mit einem Schluessel aus derselben Zahl: geoeffnet und gespeichert wird sie erst nach dem angenommenen Beweis, und nur ein Nest, das die Zahl aus dem Anker kennt, kann sie so verschliessen.',
    where: 'judgeAck (pairing-ack-proof.ts) in waitForNestPairAck (nest-pairing.ts)',
  },
  child_fsk_upgraded: {
    why: 'Behauptet eine erhöhte Stufe eines Kindes; die genannte Kennung muss ein echtes Kind dieses Verwalters sein.',
    where: 'isMyChild in handleChildFskUpgraded',
  },
  child_unlinked: {
    why: 'Löst eine Bindung: beim Kind fallen Verwalter und Sperren, beim Verwalter Outbox, Profil und Kontakte des Kindes. Darum nur das Wort des Servers (er baut den Rahmen selbst nach dem Lösen; auf dem Relay weist er den Typ ab) — und auch dann ist der Rahmen nur ein Weckruf: wie bei child_detached fragt jede Seite mit Eigentümer-Nachweis nach, ob die Bindung beim Server wirklich weg ist (2941g, 2943).',
    where: 'Lösen-Endpunkte in server.js (pushToGuardianDevices/sendToProvenSessions mit attest); im Listener askChildStillLinked (Verwalter) bzw. askOwnGuardianSlots (Kind), danach isMyChild in handleChildUnlinked',
  },
  child_linked: {
    why: 'Die Verknüpfung selbst hing schon am bezeugten Verwalter-Anker (834) — der Rückkanal daneben hing an nichts und schickte der im Rahmen genannten Gegenseite den eigenen Share-Payload. Er geht jetzt nur noch an ein eigenes Kind oder einen bezeugten Verwalter. Der Anker ist wachstums-only, darum fragt die Kind-Seite seit 2941g zusätzlich den Server (eigenes Konto, Nachweis), ob der genannte Verwalter wirklich eingetragen ist, bevor sie ihn übernimmt und die Stufe senkt.',
    where: 'askGuardianStillLinked (account-truth.ts, 2941g) vor child.handleChildLinked für role child; isGuardianAnchored bzw. isMyChild vor dem contact_reverse in handleChildLinked',
  },
  contact_share: {
    why: 'Eine Empfehlung kommt von einem Kontakt. Die deviceId im Rumpf ist unsigniert — darum zählt nur der Rahmen, den der Server nach Signatur, Mindestabstand, Sperre, Kind-Sperre und Fremden-Schalter selbst baut (2943 C6); auf dem Relay weist er den Typ ab. Dazu muss der Empfehler weiter in der eigenen Kontaktliste stehen.',
    where: '/contact-share in server.js (deliverLiveOnly mit attest, RELAY_SERVER_ONLY_TYPES); im Zweig Mitgliedschaft in loadContacts() (und nicht ausdruecklich entfernt), vor der Anzeige',
  },
  join_request: {
    why: 'Only the server builds this frame (after the signed /join-request); relayed into the inbox, any stranger could wake a founder with a request of his choosing. The frame is only a wake-up: the card is built from the pending row the server holds for this founder.',
    where: 'recordJoinRequest in server.js (sendToProvenSessions with attest, 2945l); in the branch istEigenesHausAlsGruender and the pending row from fetchJoinRequests (use-inbox-listener.ts)',
  },
  space_node_registered: {
    why: 'Gemessen statt angenommen: der Haus-Bildschirm übernimmt msg.node nicht, er prüft nur das betroffene Haus und ruft load(). Seit 1301e reist nur noch die Haus-Kennung mit.',
  },
  space_node_revoked: {
    why: 'Dieselbe Messung, derselbe Weckruf.',
  },
  node_report: {
    why: '3400: a report about the house\'s public page, which the house\'s node sealed to this founder device. Only the server builds this frame (WS node_report_send of an authenticated, active, house-wide node socket, delivered only to the founder\'s proven sessions — node and house stamped by the server); on the relay it is refused. It is opened with the house identity\'s key and kept only for a house this device founded.',
    where: 'node_report_send in server.js (sendToProvenSessions with attest, RELAY_SERVER_ONLY_TYPES); applyIncomingPageReport → isSpaceFounderDevice, readFounderPageReport (page-reports.ts)',
  },
  node_olm_from: {
    why: '3510cy: an Olm message the house\'s node wrote to this device (its house duties). Only the server builds this frame (WS node_olm_send of an authenticated main house-wide node with an active grant, to a device of the house — node and house stamped by the server); on the relay it is refused. The frame alone still decides nothing: it is opened only while the house\'s current grant names that node, a first message only from the Olm identity key of the node\'s bundle checked against that grant, and the content must name the same house.',
    where: 'node_olm_send in server.js (sendToProvenSessions with attest, RELAY_SERVER_ONLY_TYPES); applyIncomingNodeOlm (node-member-line.ts): houseNodeReaders, verifyNodeOlmBundle, olmDecryptText with the checked key',
  },
  node_wishes: {
    why: '2702x/2702fh: a packet a house node that moderates the Wünsche sealed to this device. Only the server builds this frame (WS node_wishes_send of an authenticated, active, house-wide node socket — node and house stamped by the server); on the relay it is refused. The frame alone still decides nothing: it is opened only while the founder\'s grant for that node is on, and every record inside is checked against its own signer (a node\'s with the key from the grant, a member\'s with its account chain).',
    where: 'node_wishes_send in server.js (sendToProvenSessions with attest, RELAY_SERVER_ONLY_TYPES); applyIncomingNodeWishes → activeWishNode, then applyIncomingSpaceWishes / verifyAnyWishProof (space-wishes.ts)',
  },

  // ── Not measured in 1298 — classified later, each from a measurement ────
  // A17 — derive yes, guess never. An entry nobody has checked gets no proof
  // claim but the step that checks it; every entry below has been checked.
  device_revoked: {
    why: 'Reiner Weckruf ohne Inhalt: die Wahrheit holt und prueft maybeCheckRevocation selbst — signiertes Flag gegen das lokale Konto-Roster. Ein Fremder loest hoechstens einen Abgleich aus, den das Geraet ohnehin macht.',
  },
  device_suspended: {
    why: 'Derselbe Weckruf fuer die Fern-Stilllegung (maybeCheckSuspension), dieselbe Begruendung.',
  },
  device_hold_notice: {
    why: 'Traegt nur die Namen der Verwalter an ein Geraet, das auf deren Ja wartet (1951b). Uebernommen wird er erst, wenn der Server dem Geraet auf seine eigene unterschriebene Frage bestaetigt, dass es wirklich wartet — sonst stellte jeder, der die Kennung kennt, dort einen beliebigen Namen hin.',
    where: 'acceptDeviceHoldNotice (device-hold.ts) — versiegelter Umschlag, dann ownHoldStatus gegen /identity/device-hold',
  },
  device_hold_changed: {
    why: 'Reiner Weckruf ohne Inhalt: jede Seite fragt danach selbst unterschrieben beim Server, wie es steht (refreshOwnDeviceHold, die Liste der gesendeten Fragen, der Vertrauensstatus aus /whoami). Ein gefaelschter Rahmen kostet eine Anfrage.',
  },
  child_device_hold_changed: {
    why: 'Derselbe Weckruf fuer den Verwalter: seine Liste holt fetchChildDeviceHolds unterschrieben beim Server, aus dem Rahmen wird nichts gelesen.',
  },
  device_add_anchor: {
    why: 'Ein Geraet im Kopplungs-Schirm tritt keinem Konto bei, dessen Koppler den Kurzcode nicht kennt (1301ab). Der Koppler wuerfelt den Code, legt ihn IN den versiegelten Anker und zeigt ihn nur auf seinem eigenen Schirm; der Mensch tippt ihn am neuen Geraet ein. Wer nur den QR gesehen hat, kennt ihn nicht. Der Zweig sammelt Anker und laesst nur den mit dem getippten Code wirken — ein frueher Fremd-Anker verdraengt den echten also nicht. Ein Anker ohne Code (Geraet auf altem Stand) wirkt nie; der Schirm sagt, warum.',
    where: 'AnchorInbox.pick (pairing-code-gate.ts) in OnboardingScreen und ShowThisDeviceCodePanel — der Zweig selbst reicht nur das Ereignis weiter',
  },
  space_sender_key_share: {
    why: 'Der Gruppen-Sendeschluessel reist als Olm-Nachricht — der Umschlag beglaubigt seinen Absender, er laesst sich nur mit passender 1:1-Sitzung oeffnen.',
    where: 'handleIncomingSenderKeyShare (sender-key-distribution.ts)',
  },
  space_sync_request: {
    why: 'Schickt Haus-Daten HINAUS, und genau darum glaubt er dem Rahmen nichts: die Antwort laeuft durch denselben Ausgangs-Filter wie jeder Sync (syncPayloadForRecipient, in 1274 gebaut und gemessen) und geht libsignal-versiegelt an die GENANNTE Kennung. Wer die Kennung eines echten Mitglieds nennt, laesst dem echten Mitglied seinen vollen Stand zukommen — lesen kann ihn nur das. Ohne Sitzung mit dem Ziel geht gar nichts hinaus. Gelesen, nicht neu gemessen, wie in 1301w verlangt.',
    where: 'syncPayloadForRecipient + sendSpaceSync (no_session ohne Sitzung) im Zweig; Messung in 1274h/1274i',
  },
  child_link_request: {
    why: 'Der Anfang einer Verwalter-Bindung wird gegen Unterschrift und selbst-zertifizierenden Schluessel geprueft.',
    where: 'acceptIncomingChildLinkRequest (child-link-requests.ts)',
  },
  child_link_name_ask: {
    why: 'Fragt nach dem Namen zu einer Bitte, die auf diesem Geraet wartet. Geantwortet wird nur, wenn der mitgeschickte Schluessel genau die gescannte Verwalter-Kennung ergibt, und der Name ist fuer diesen Schluessel versiegelt: wer auch immer fragt, lesen kann ihn nur der Verwalter.',
    where: 'answerChildLinkNameAsk (child-link-pending.ts)',
  },
  child_link_declined: {
    why: 'Die Absage wird geprueft, bevor die eigene offene Bindung als abgelehnt markiert wird.',
    where: 'verifyChildLinkDecline (child-link-requests.ts)',
  },
  child_link_consent_request: {
    why: 'Die Zweit-Zustimmung eines Mit-Verwalters, geprueft gegen Unterschrift und selbst-zertifizierenden Schluessel, dazu die eigene Kind-Liste.',
    where: 'acceptIncomingConsentRequest (child-link-consent.ts)',
  },
  child_link_consent: {
    why: 'Schliesst eine Verwalter-Bindung ab und haengt an einer geprueften Zustimmung.',
    where: 'verifyChildLinkConsent ueber applyIncomingChildLinkConsent (child-link-consent.ts)',
  },
  child_link_consent_declined: {
    why: 'Beendet eine offene Bindung, geprueft wie ihre Zustimmung.',
    where: 'applyIncomingChildLinkConsentDecline (child-link-consent.ts)',
  },
  child_contact_approved: {
    why: 'Die 297-Kette: Kennung in getVerwalter(), Verwalter-Schluessel aufgeloest, Unterschrift ueber Kind, Kontakt, Zeit und verschlossenen Namen geprueft, Replay-Merker fortgeschrieben.',
    where: 'applyApprovedContact (use-child-actions.ts)',
  },
  child_contact_revoked: {
    why: 'Dieselbe Kette fuer den Entzug (454z).',
    where: 'handleChildContactRevoked (use-child-actions.ts)',
  },
  child_contact_revoked_ack: {
    why: 'Die Quittung des Kindes wird gegen dessen Schluessel geprueft, bevor der Merker beim Verwalter faellt.',
    where: 'handleContactRevokedAck (contact-grants.ts)',
  },
  child_pull_contact_revokes: {
    why: 'Waehlt nur aus, WESSEN vorgemerkte Widerrufe neu verschickt werden, und die gehen an genau dieses Kind. Gemessen: fremde Kennung sendet nichts, echtes Kind nur an sich, leere Kennung nur an die eigenen Kinder.',
  },
  child_pull_guardian_settings: {
    why: 'Dasselbe fuer gehaltene Zustellungen; syncAuditRebindFromState liest nur eigenen Stand. Gemessen wie child_pull_contact_revokes — und fuer das echte Kind MUSS etwas hinausgehen, denn das ist der Abhol-Weg der eigenen App (1301f).',
  },
  guardian_delivery_ack: {
    why: 'Raeumt eine gehaltene Zustellung erst ab, wenn der mitgeschickte Schluessel sich selbst auf die Kind-Kennung zertifiziert, die Unterschrift ueber Kind, Schluessel und Zeit aufgeht und der Zeitstempel nicht vor der Zustellung liegt.',
    where: 'handleGuardianDeliveryAck (guardian-delivery-outbox.ts)',
  },
  guardian_delivery_refused: {
    why: 'Die endgueltige Absage des Kindes (3356b). Sie raeumt nichts weg, sie beendet nur das Nachstellen eines gehaltenen Pakets — und auch das erst, wenn der mitgeschickte Schluessel sich selbst auf die Kind-Kennung zertifiziert, die Unterschrift ueber Kind, Schluessel, Zeit, Paket-Stempel und Grund aufgeht, der Stempel genau das gehaltene Paket nennt und der Grund dem gehaltenen Paket nicht widerspricht (eine „unsigniert"-Absage fuer ein signiertes Paket zaehlt nicht).',
    where: 'handleGuardianDeliveryRefusal (guardian-delivery-outbox.ts)',
  },
  child_calendar_sub_approved: {
    why: 'Kalender-Abos in der App gibt es seit 3791 nicht mehr. Ein Ja von einer aelteren Verwalter-App wird weder geprueft noch uebernommen — nur quittiert, damit jenes Geraet aufhoert zuzustellen, und nur an ein Geraet der eigenen Verwalter. Eine Faelschung raeumt damit hoechstens ein gehaltenes Kalender-Paket, das um nichts mehr bittet.',
    where: 'isMyGuardianDevice in ackSelfDetermined, gerufen von handleRetiredCalendarSubAnswer (use-child-actions.ts)',
  },
  child_calendar_sub_revoked: {
    why: 'Wie child_calendar_sub_approved (3791): die Ruecknahme einer Kalender-Freigabe von einer aelteren Verwalter-App wird nur quittiert, an ein Geraet der eigenen Verwalter, und nichts wird geraeumt.',
    where: 'isMyGuardianDevice in ackSelfDetermined, gerufen von handleRetiredCalendarSubAnswer (use-child-actions.ts)',
  },
  child_space_join_approved: {
    why: 'Verwalter-Kette; setzt die Marke, an der join_response haengt.',
    where: 'handleChildSpaceJoinApproved (use-child-actions.ts)',
  },
  child_group_create_approved: {
    why: 'Verwalter-Kette wie beim Gruppen-Ja, dazu die Bestaetigung des Verwalters (1346). Die Unterschrift deckt Kind, Wunsch, die Pruefsumme ueber Name und Mitglieder und die Zeit; das Kind-Geraet vergleicht die Pruefsumme mit dem, was es haelt, bevor irgendetwas angelegt wird.',
    where: 'handleChildGroupCreateApproved (use-child-actions.ts)',
  },
  child_calendar_invite_approved: {
    why: 'Verwalter-Kette wie beim Gruppen-Ja (4175), dazu die Bestaetigung des Verwalters (1346). Die Unterschrift deckt Kind, Termin, die Pruefsumme ueber das, was der Verwalter gesehen hat, und die Zeit; das Kind-Geraet legt die gehaltene Einladung erst ab, wenn sie dieselbe Pruefsumme ergibt, und erst nach dem Replay-Merker.',
    where: 'handleChildCalendarInviteApproved (use-child-actions.ts)',
  },
  child_group_join_approved: {
    why: 'Verwalter-Kette wie bei der Kontakt-Freigabe, dazu die Bestaetigung des Verwalters (1346). Kein Server prueft hier vor: erst nach Unterschrift ueber Kind, Gruppe und Zeit und dem Replay-Merker entsteht die gehaltene Gruppe.',
    where: 'handleChildGroupJoinApproved (use-child-actions.ts)',
  },
  child_guardian_state: {
    why: 'Übernommen wird nur für ein Kind aus der eigenen server-gelieferten Kind-Liste und nur, wenn genau dieses Kind-Gerät den Stand unterschrieben hat — mit seinem bekannten Schlüssel oder einem, der sich selbst auf die Kind-Kennung zertifiziert; je Eintrag gewinnt dann der spätere Setz-Zeitpunkt.',
    where: 'openChildGuardianState (child-guardian-state.ts, 1707) — vor adoptChildGuardianState',
  },
  guardian_pull_child_state: {
    why: 'Stößt nur an, dass dieses Kind-Gerät seinen eigenen Stand an seine eigenen, vom Server gelieferten Verwalter meldet — nichts aus dem Rahmen wird geglaubt, die Empfänger kommen nicht aus ihm, und ein Mindestabstand hält eine Flut von Nachfragen bei einer Meldung — beim eigenen Stand (scheduleChildGuardianStateSend) wie beim Lauf der wartenden Kind-an-Verwalter-Meldungen (noteGuardianReturned, seit 2912x).',
  },
  child_guardian_relay: {
    why: 'Der verschlossene Kind-zu-Verwalter-Trichter. Der Umschlag ist PWCv1 und damit KEIN Absender-Nachweis — der Siegel-Schlüssel des Verwalters ist halb-öffentlich, und die äußere child_id wählte bis 2943 jeder selbst. Jetzt zählt nur der Rahmen, den der Server aus der nachgewiesenen Kind-Sitzung baut (child_id = Sitzung, nur an deren Verwalter); die innere child_id muss dieser gleichen.',
    where: 'WS-Zweig guardian_relay in server.js (auth_owner + is_child, child_id aus der Sitzung, attest); im Zweig innere == äußere child_id und isMyChild VOR jedem Unter-Handler (handleGuardianRelay, use-child-actions.ts)',
  },
  guardian_relay_ack: {
    why: 'Macht eine Kind-Meldung fuer ein Verwalter-Geraet zugestellt und raeumt sie damit womoeglich aus der Warteschlange. Geglaubt wird nur einem eigenen, lokal verankerten Verwalter-Geraet: die Unterschrift ueber Geraet, Kind und relay_id wird mit DEM Schluessel geprueft, fuer den die Meldung verschlossen wurde, nicht mit einem aus dem Rahmen, und nur fuer einen Stand, der noch wartet. Seit 1989 kann die Quittung einen ZWEITEN, eigens unterschriebenen Abschnitt tragen — wie gross das Konto des quittierenden Geraets ist; er entscheidet, ob die Meldung liegen bleibt, und geht seine eigene Unterschrift nicht auf, zaehlt die ganze Quittung nicht.',
    where: 'handleGuardianRelayAck (guardian-relay-outbox.ts)',
  },
  guardian_audit_note: {
    why: 'Geprueft wird nicht die Notiz, sondern die Unterschrift der HANDLUNG, von der sie erzaehlt.',
    where: 'acceptGuardianAuditNote (child-guardian-audit.ts)',
  },
  guardian_audit_rebind: {
    why: 'Haengt Protokoll-Eintraege um und prueft dafuer die eigene Kind-Liste — eine Unterschrift traegt er nicht.',
    where: 'isMyChild in handleGuardianAuditRebind (use-child-actions.ts)',
  },
  contact_request: {
    why: 'Legt eine Anfrage mit Namen in die Menschen-Liste. Anfragen von Unbekannten sind gewollt — aber nur durch die Tür, die Unterschrift, Mindestabstand, Sperre und den Schalter „keine Anfragen von Unbekannten“ prüft. Über den Relay ginge jede Kennung samt fremdem Namen an allen vier vorbei.',
    where: '/contact-request in server.js baut den Rahmen erst nach allen vier Prüfungen (1859a)',
  },
  soft_block_set: {
    why: '5725: a wake-up only — a house set a time block on me. Nothing of the frame is taken: the house screen asks its own blocks again with the signed list (/soft-blocks), which hands the full rows to the blocked person alone. A forged frame costs one extra question.',
  },
  soft_block_revoked: {
    why: '5725: the same wake-up when a house lifts a time block — the input frees itself without a reload, read from the signed list, never from the frame.',
  },
  house_doors_changed: {
    why: '7197x: a wake-up only — a house set or lifted a ban. Whom it catches is asked of the server (/space-ban/closed) with the own session. A forged frame costs one extra question.',
  },
  recovery_copy_requested: {
    why: '5356bf: a content-free nudge that someone asked for the account\'s recovery copy. Nothing of the frame is taken: the requests are read from the server with my own proof. A forged frame costs one extra question.',
    where: 'checkRecoveryCopyRequests (use-inbox-listener.ts)',
  },
  nest_line_knock: {
    why: '6314: a contact\'s Nest knocks for the direct line. The room opens only for a Nest whose card I hold, under that card\'s line key, or through a door sealed to me and signed by a member of a house I am in.',
    where: 'answerNestLineKnock (nest-contact-line.ts), openNestDoor (nest-carry-receive.ts)',
  },
  nest_carry: {
    why: '6314: a contact\'s Nest carries a packet the contact\'s own device sealed to me and signed. Taken only when the seal opens with my key and names me, the signature of the author\'s key holds, and the packet passes the same checks as a frame of the pair line.',
    where: 'handleNestCarry (nest-carry-receive.ts)',
  },
} as const satisfies Record<string, Pick<InboxProofEntry, 'why' | 'where'>>;

export type InboxAdmission = {
  /** Darf der Zweig anlaufen? */
  pass: boolean;
  /** Warum nicht — nur fürs Protokoll dieses Geräts, nie für den Absender (S10). */
  reason: 'ok' | 'no-entry' | 'never-from-wire' | 'no-attested-sender' | 'not-a-server-frame';
};

/**
 * Was der Eingang über einen Rahmen WEISS — nie aus dem Rumpf, immer aus der
 * Leitung selbst (**S17**).
 */
export type InboxProofContext = {
  /** Die vom Umschlag beglaubigte Absender-Kennung (1536). */
  senderDeviceId?: string;
  /** Der Rahmen trägt die Beglaubigung des Servers für diese Verbindung (1859). */
  serverFrame?: boolean;
};

/** The table as the core holds it, with the sentences beside each row. */
let table: Record<string, InboxProofEntry> | null = null;
export function inboxSenderProof(): Record<string, InboxProofEntry> {
  if (table) return table;
  const why = INBOX_PROOF_WHY as Record<string, { why: string; where?: string }>;
  table = Object.fromEntries(deliveryAsk<Array<[string, InboxProofKind]>>({ q: "ipTable" }).map(([type, kind]) => [type, { kind, ...(why[type] ?? { why: "" }) }]));
  return table;
}

function lineOf(auth?: InboxProofContext | null) {
  return {
    ...(typeof auth?.senderDeviceId === "string" ? { sender: auth.senderDeviceId } : {}),
    serverFrame: auth?.serverFrame === true,
  };
}

/**
 * 5136f: types that come into `inbox:<me>` for ANOTHER ear of this device, not
 * for the inbox: a contact's Nest answers my mail there (`nest_mail_ack`,
 * `_held`, `_undeliverable`, `_withdrawn`), and the Nest mail route (`nest-mail-send.ts`)
 * hears them on its own room handler and checks the Nest's signature itself.
 * The inbox keeps refusing them (no row, nothing runs here) but writes no
 * „inbox refused" line for them — that line read as a lost answer (P324).
 *
 * 6558: the same holds for the server's own frames on the inbox line — the
 * join answer (`joined`) and the nonce for the ownership proof
 * (`auth_challenge`, read by the proof's own listener in `ownership-proof.ts`).
 * They came on every line start and filled every report with
 * „inbox refused auth_challenge/joined no-entry" (#420, 61 lines in 60 reports),
 * which read as a refused delivery.
 *
 * 6616: and the server's answer to a wake-up sent over the proven line
 * (`push_wakeup_result`, read by the request's own listener in
 * `signal/line-wake.ts`) — every knock from a locked phone left one such line
 * (#428). The scenario `connection.nest-carry` checks every type of this set.
 */
export const OTHER_EAR_TYPES: ReadonlySet<string> = new Set(["nest_mail_ack", "nest_mail_held", "nest_mail_undeliverable", "nest_mail_withdrawn", "joined", "auth_challenge", "push_wakeup_result"]);

/**
 * Der Riegel selbst. Läuft ganz oben in `handleMessage`, vor dem ersten Zweig.
 *
 * `auth` ist die vom Umschlag beglaubigte Absender-Kennung und reist bewusst
 * AUSSERHALB der Nachricht (1536): ein Feld im Rumpf wäre kein Nachweis, sondern
 * eine Behauptung (**S17**). 4454bh: die Entscheidung ist die des Kerns.
 */
export function admitInboxMessage(
  type: unknown,
  auth?: InboxProofContext | null,
): InboxAdmission {
  const admission = deliveryAsk<InboxAdmission>({ q: "ipAdmit", type: typeof type === "string" ? type : null, ...lineOf(auth) });
  // 6314: a refusal says so on THIS device (never to the sender, S10) — the
  // type and the reason, no content. Without it a type that lacked its row
  // (nest_carry, 4220cl → 6314) was refused for days and nobody could see it.
  if (!admission.pass && !(typeof type === "string" && OTHER_EAR_TYPES.has(type))) logDiag("delivery", "inbox refused", `${typeof type === "string" ? type.slice(0, 40) : typeof type} ${admission.reason}`);
  return admission;
}

/**
 * Dieselbe Entscheidung, aber gegen einen MITGEGEBENEN Eintrag statt gegen die
 * Tabelle. Getrennt, damit der Pruefstand jede Nachweis-Art messen kann, auch
 * wenn gerade kein Typ auf ihr steht.
 */
export function admitByProof(
  entry: InboxProofEntry | undefined,
  auth?: InboxProofContext | null,
): InboxAdmission {
  return deliveryAsk<InboxAdmission>({ q: "ipAdmit", kind: entry ? entry.kind : null, ...lineOf(auth) });
}
