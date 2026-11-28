/**
 * Kontakte-only-Anruf-Gate für das gesperrte Gerät — Web-Seite (Aufgabe 550q,
 * Aras' Variante B).
 *
 * Am gesperrten/zugeklappten Gerät trifft ein Anruf zuerst als FCM-Wecksignal
 * ein, BEVOR die WebView wach ist — das Web-Gate ({@link shouldDropIncomingFrom})
 * greift dort noch nicht. Damit auch dann nur ein KONTAKT klingelt (Aras 550n/
 * 550q), spiegelt dieses Modul die erlaubten Anruf-Pair-Rooms in die native Hülle
 * ({@link nativeSetCallContacts}); der FCM-Dienst prüft sie und weist einen
 * Nicht-Kontakt STILL ab.
 *
 * Was gespiegelt wird, ist inhaltsfrei und verlässt das Gerät nie: nur die OPAKEN
 * Raum-IDs `deriveRoomId(meinGerät, kontaktGerät)` (laufen ohnehin durchs
 * Signaling) plus ein „Fremde erlauben"-Flag. KEINE Kontaktliste, keine Namen,
 * keine IDs — der Server kennt nichts davon (eiserne Regel).
 *
 * DER ERLAUBTE RAUM-SATZ IST DER ENGE ({@link resolveCallTargets}) — und das ist
 * die Antwort auf die Frage, die hier bis 1650 als offen stand.
 *
 * Sie stand so da: „Ob der Eingang eigenständig enger werden sollte, ist die
 * umgekehrte Richtung und ausdrücklich NICHT mit 1561 beantwortet — gemessen hat
 * sie niemand." Inzwischen hat sie jemand gemessen, und zwar dreimal:
 *
 *  • Der WEG (Tester, 1650e — 57 Prüfungen, echter Signaling-Server, echte
 *    RFC-8291-Nutzlast): schreibt ein Kontakt die Kennung eines UNBETEILIGTEN in
 *    seine eigene Geräte-Liste, wächst dieser Satz von 1 auf 2, ein Weckruf des
 *    Unbeteiligten wird angenommen statt abgewiesen, und der Rück-Weckruf
 *    (`kind: 'deliver'`) kommt bei ihm nachweislich an. Ohne die Behauptung kommt
 *    dort nichts an. Also ging über den weiten Satz sehr wohl etwas HINAUS —
 *    einwärts war nur der erste Schritt.
 *  • Das GEWICHT (Tester, 1652c): derselbe geweitete Satz trägt das
 *    Empfänger-Gate für eingehende Anrufe. Nach der Behauptung eines Dritten
 *    erreichte ein Unbeteiligter den Klingel-Zustand — bei unverändert
 *    `allowStrangers=false`, also gegen Aras' Regel „ohne Kontakte gibt es keinen
 *    Anruf" (550n/550q). Und weil dieser Satz an die native Hülle gespiegelt
 *    wird, klingelte er am GESPERRTEN Bildschirm mit (**S16**).
 *  • Der PREIS (Tester, 1650h — 47 Prüfungen, alle Verfassungen ehrlich): der
 *    ANKER fällt nie weg, `collect()` nimmt das bekannte Kontakt-Gerät in BEIDEN
 *    Fassungen bedingungslos auf. Verloren geht also nie der Kontakt selbst,
 *    sondern nur ein ZUSATZ-Gerät ohne beglaubigte Liste. Genau das war der
 *    Unterschied zu 1583e, wo dieselbe Enge einem ehrlichen Verwalter am Ende
 *    NULL belegte Geräte ließ und darum abgelehnt wurde.
 *
 * WAS DIE ENGE HIER KOSTET (**P14**, gemessen 1650h): ein ehrliches Zusatz-Gerät,
 * dessen Liste keinen Beweis trägt, klingelt bei mir nicht mehr — weder im Web
 * noch am gesperrten Bildschirm. Auf der Seite, die es beheben kann, steht dafür
 * seit 1562 ein app-weiter Hinweis (`GuardianCertBanner`, Fall `"contacts"`), und
 * EINE Geste behebt es. Auf MEINER Seite bleibt es still — der stille Abwurf ist
 * Absicht (454ar/550q: kein Existenz-/Online-Leak zum Anrufer).
 *
 * KEIN RÜCKFALL (**S12**): es gibt hier keinen Schalter und kein „wenn der Topf
 * leer ist, nimm doch die rohe Liste". Ein leerer Beweis-Topf ist die RICHTIGE
 * Antwort, nicht ein Notfall — auch im Startfenster, bevor
 * `verifyStoredAttestations()` gelaufen ist (**P16**; der Nachzug hängt an
 * `aregoland-contacts-changed`, siehe {@link setupNativeCallContactsSync}).
 */

import { resolveCallTargets } from "@/app/lib/call-targets";
import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { loadIdentity } from "@/app/auth/identity";
import { strangerCallsAllowed, UNKNOWN_POLICY_CHANGED_EVENT } from "@/app/lib/menschen-unknown";
import { nativeSetCallContacts } from "@/app/lib/native/bridge";
import { IDENTITY_CONTACTS_CHANGED_EVENT, listIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { readIdentityKeys } from "@/app/lib/identities/keys";
import { listGroupIds, loadGroupMembers, subscribeGroupMembersChanged } from "@/app/lib/menschen-group-members";
import { groupCountsAsMine } from "@/app/lib/group-call-ring-gate";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4932e: who may ring the locked device is the core's (card App part
 * `ringgate`, `core/src/cards/app/ring_gate.rs`, card 0 0.134.8): which
 * contacts, profile contacts and group members count, from which own device,
 * the shell's payload and whether a call may wake for a room. The contacts,
 * blocks, identities, groups and the narrow targets are other cards'
 * answers; they come with the question, and the rooms are united here.
 */
function gateAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { ringgate: { q, a: JSON.stringify(a) } });
}

/** The rooms of the (own device, peer) pairs the core names, each once, in order. */
function roomsOf(pairsText: string): string[] {
  const rooms = new Set<string>();
  for (const [own, peer] of JSON.parse(pairsText) as Array<[string, string]>) {
    for (const t of resolveCallTargets(own, peer)) rooms.add(t.roomId);
  }
  return [...rooms];
}

/**
 * Die erlaubten Anruf-Pair-Rooms dieses Geräts.
 *
 * Doppelt genutzt: als Spiegel-Satz für die native Hülle (Gate am gesperrten
 * Gerät) UND als Kandidaten-Satz, gegen den die verschleierte Raum-Kennung eines
 * Anruf-Weckrufs aufgelöst wird (905a, siehe `call-room-token.ts`).
 */
export function allowedCallRooms(): string[] {
  // Blockierte Kontakte spiegelt der Core NICHT — sonst klingelt das gesperrte
  // Gerät für einen blockierten Anrufer (Parität zum Web-Gate). 1650: je Paar
  // die ENGE Fassung (`resolveCallTargets`, **S13**). 3301 (H4e): ein Kontakt
  // einer weiteren eigenen Identität klingelt in deren Raum.
  const contacts = loadContacts().map((c) => ({ deviceId: c.deviceId, blocked: isBlocked(c.deviceId) }));
  const identities = listIdentityContacts().map((c) => ({ deviceId: c.deviceId, blocked: isBlocked(c.deviceId), own: readIdentityKeys(c.identityId)?.deviceId }));
  return roomsOf(gateAsk<string>("pairs", { me: loadIdentity()?.deviceId, contacts, identities }));
}

/**
 * 3509p: the pair rooms with the members of every group that is really mine
 * (`groupCountsAsMine`) — the sleeping device's half of „every member rings in
 * the group call" (11.12). They admit ONLY a group ring: its push is blinded
 * under the group label (`groupRingTag`), so a direct call from the same
 * person (a plain tag) never matches here and still meets {@link allowedCallRooms}.
 * Blocked people and my own devices stay out; a profile's group rings in its
 * own identity's rooms (3301 H5c).
 */
export function groupCallRooms(): string[] {
  const me = loadIdentity()?.deviceId;
  const ids = listGroupIds();
  const owners = JSON.parse(gateAsk<string>("owners", { me, kreis: ids.map((g) => kreisDeviceId(g)) })) as string[];
  const groups = ids.map((g, i) => ({
    own: owners[i],
    mine: groupCountsAsMine(g, owners[i]),
    members: loadGroupMembers(g).map((m) => ({ deviceId: m.deviceId, blocked: isBlocked(m.deviceId) })),
  }));
  return roomsOf(gateAsk<string>("groupPairs", { me, groups }));
}

/** JSON-Payload für die native Hülle: erlaubte Anruf-Rooms + Fremd-Flag (+ 3509p Gruppen-Räume). */
export function computeCallContactsPayload(): string {
  return gateAsk<string>("payload", { strangers: strangerCallsAllowed(), rooms: allowedCallRooms(), groupRooms: groupCallRooms() });
}

/**
 * Darf ein Anruf-Wecksignal für DIESEN Raum durch? Genau die Frage, die die
 * native Hülle in `CallContactsStore.resolveIncoming` stellt — hier für die
 * Web-Seite, aus derselben Quelle gespeist.
 *
 * BEIDE Felder der Nutzlast zählen, nicht nur der Raum-Satz: `allowStrangers`
 * ({@link strangerCallsAllowed}) ist lebendig (FSK 16+ mit bestätigtem Alter,
 * `SELF_UNLOCK_TESTPHASE` (core)). Wer sich bewusst für Fremde geöffnet hat,
 * würde sonst ohne Grund und ohne Hinweis nicht mehr klingeln (**P14** / **P16**).
 */
export function callRoomAllowed(room: string, groupRing = false): boolean {
  // The group rooms only count for a group ring (3509p); the core ignores them otherwise.
  return gateAsk<boolean>("allowed", { strangers: strangerCallsAllowed(), room, groupRing, rooms: allowedCallRooms(), groupRooms: groupRing ? groupCallRooms() : [] });
}

/**
 * Spiegelt den aktuellen Stand in die Hintergrund-Pfade:
 *  - Android-Hülle (SharedPreferences via NativeBridge) — Gate am gesperrten Gerät.
 *  - Web-Service-Worker (IndexedDB) — 1654: derselbe Effekt für Browser/PWA.
 * No-Op, wo es die jeweilige Hülle nicht gibt.
 *
 * 1654: Der Service Worker ist der ZWEITE Empfänger desselben Satzes, kein
 * zweiter Satz. Er baut sich seine Erlaubnis nicht selbst zusammen — sonst
 * müsste jede Verengung von {@link allowedCallRooms} (zuletzt 1650) an zwei
 * Stellen nachgezogen werden, und die zweite vergisst man.
 */
export function syncCallContactsToNative(): void {
  const payload = computeCallContactsPayload();
  try {
    nativeSetCallContacts(payload);
  } catch {
    /* keine native Hülle */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      void navigator.serviceWorker.ready.then((reg) => {
        reg.active?.postMessage({ type: "SET_CALL_CONTACTS", contacts: payload });
      });
    }
  } catch {
    /* kein Service-Worker */
  }
}

/**
 * Hängt die Spiegelung an alle Ereignisse, die den erlaubten Raum-Satz ändern
 * können: Kontakte (hinzugefügt/entfernt/blockiert), Geräte-Listen der Kontakte,
 * FSK-Stufe und der „Anfragen erlauben"-Schalter (beeinflussen das Fremd-Flag).
 * Spiegelt einmal sofort. Gibt eine Cleanup-Funktion zurück.
 */
export function setupNativeCallContactsSync(): () => void {
  const sync = () => syncCallContactsToNative();
  sync();
  // Kontakte (Add/Entfernen/Block) und ihre Geräte-Listen laufen über
  // „contacts-changed"; FSK-Stufe und „Anfragen erlauben" beeinflussen das
  // Fremd-Flag. Roster-Updates ohne Kontakt-Änderung holt der nächste
  // contacts-changed / App-Start nach.
  const events = [
    "aregoland-contacts-changed",
    "aregoland-fsk-updated",
    "aregoland-contact-request-policy-changed",
    // 4936o: „Anrufe von Unbekannten" decides the stranger flag now.
    UNKNOWN_POLICY_CHANGED_EVENT,
    IDENTITY_CONTACTS_CHANGED_EVENT, // 3301 (H4e): a profile's contacts ring too
  ];
  for (const e of events) window.addEventListener(e, sync);
  // 3509p: groups and their members change the group rooms — in bursts (a
  // group sync writes many), so mirrored once the burst is over.
  let groupTimer: ReturnType<typeof setTimeout> | null = null;
  const offGroups = subscribeGroupMembersChanged(() => {
    if (groupTimer) clearTimeout(groupTimer);
    groupTimer = setTimeout(() => { groupTimer = null; sync(); }, 500);
  });
  return () => {
    for (const e of events) window.removeEventListener(e, sync);
    offGroups();
    if (groupTimer) clearTimeout(groupTimer);
  };
}
