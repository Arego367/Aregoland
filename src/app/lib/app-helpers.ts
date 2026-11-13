/**
 * Pure helpers used by App.tsx and its extracted hooks.
 * No React, no module-side-effects.
 */

import { isChildStrangerScreened, isChildStrangersOff } from "@/app/lib/child-lock";
import { isDeviceId } from "@/app/auth/crypto";
import { forwardStrangerRequestToGuardians } from "@/app/lib/parent-inbox";
import { loadGroupMembers, groupRosterNameOf, type GroupMember } from "@/app/lib/menschen-group-members";
import { getLearnedIdentityKey, getLearnedIdentityName } from "@/app/lib/learned-identity-keys";
import { deriveRoomId } from "@/app/auth/share";
import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { getContactNote } from "@/app/lib/contact-notes";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { getSharedContactProfile } from "@/app/lib/shared-contact-profiles";
import { loadPersistedChats } from "@/app/lib/chats";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { loadIdentity, loadAlId, normalizeAlId } from "@/app/auth/identity";
import i18n from "@/i18n/i18n";
import { NO_NAME, wireName, type ShareableName } from "@/app/lib/shareable-name";
import { defaultPushEnabled } from "@/app/lib/notif-settings";
import { readLocal } from "@/app/lib/local-store";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { getIdentity } from "@/app/lib/identities/registry";
import { isOwnContactPeer } from "@/app/lib/contact-added-notice";

export function readNotifSettings() {
  try {
    return {
      push: defaultPushEnabled(),
      messages: true,
      calls: true,
      sounds: true,
      ...JSON.parse(readLocal('aregoland_notifications') ?? '{}'),
    };
  } catch {
    return { push: defaultPushEnabled(), messages: true, calls: true, sounds: true };
  }
}

/**
 * Der von MIR SELBST lokal vergebene Spitzname eines Kontakts
 * (`ContactNote.nickname` aus `contact-notes.ts` — rein lokal pro Gerät, wird nie
 * geteilt und nie über P2P verschickt).
 *
 * 732 (Forgejo #70): Ein selbst vergebener Spitzname war reine Notiz und wurde
 * nirgends als Anzeigename genutzt — die App zeigte weiter den Namen, den der
 * Kontakt bei sich gesetzt hat (Aras: „mein Eintrag soll angezeigt werden, nicht
 * was der Kontakt bei sich hat"). Er hat darum überall Vorrang, wo der
 * Einzelkontakt namentlich erscheint.
 *
 * Liefert den getrimmten Spitznamen, sofern gesetzt und selbst keine rohe
 * Geräte-ID (439k/711 — eine Kennung ist nie ein Anzeigename), sonst `""`, damit
 * Verwender ihn direkt als `localContactNickname(id) || …` verketten können.
 */
export function localContactNickname(deviceId: string): string {
  if (!deviceId) return "";
  const nick = getContactNote(deviceId)?.nickname?.trim();
  return nick && !isDeviceId(nick) ? nick : "";
}

/**
 * 320a: Resolves a sender's display name from the local directory by their
 * Aregoland-ID. The incoming-message/call-signal receive points carry no name,
 * so without this lookup the raw ID would surface in the guardian inbox AND in
 * the incoming-call banner (424h). Priority order — same as the chat header (419):
 * eigener lokaler Spitzname (732) → linked-child name → contact store →
 * contact-shared profile (displayName, then nickname) → existing chat entry →
 * AL-ID as a readable last resort →
 * „Unbekannt" placeholder (439k: never the raw device-ID, Forgejo #23/#59).
 * Every name source is filtered through {@link isDeviceId} so a value that is
 * itself a bare device-ID (nameless account whose displayName defaults to the
 * deviceId) never surfaces as a user-facing name.
 *
 * Die Kaskade selbst steht in {@link resolveKnownSenderName}; hier hängt nur der
 * Platzhalter dran.
 */
export function resolveSenderDisplayName(deviceId: string): string {
  return resolveKnownSenderName(deviceId) ?? i18n.t("menschen.unknownLabel");
}

/**
 * Wie {@link resolveSenderDisplayName}, aber OHNE meinen eigenen lokalen
 * Spitznamen — für Namen, die das Gerät VERLASSEN.
 *
 * 732: Der Spitzname aus `ContactNote` ist ausdrücklich rein lokal (er wird nie
 * geteilt und nie über P2P verschickt, siehe `contact-notes.ts`). Er gehört in
 * jede Anzeige, aber in KEINE Struktur, die verschickt oder abgeglichen wird —
 * sonst erführe der Kontakt (oder eine ganze Gruppe), wie ich ihn bei mir nenne.
 * Wer einen aufgelösten Namen in eine Gruppen-Mitgliederliste, einen Roster,
 * eine Einladung oder sonst etwas schreibt, das gesendet wird, nimmt DIESE
 * Funktion; für alles rein Angezeigte {@link resolveSenderDisplayName}.
 */
export function resolveShareableSenderName(deviceId: string): ShareableName {
  return resolveKnownShareableName(deviceId) ?? (i18n.t("menschen.unknownLabel") as ShareableName);
}

/**
 * Wie {@link resolveShareableSenderName}, aber `null` statt „Unbekannt". Für
 * alles, was einen Namen in einen gespeicherten oder gesendeten Datensatz
 * EINFRIERT: der Platzhalter wäre beim Empfänger von einem echten Namen nicht
 * mehr zu unterscheiden (0.1.60) — dort steht dann `NO_NAME`, und der Empfänger
 * löst beim Rendern selbst auf.
 */
export function resolveKnownShareableName(deviceId: string): ShareableName | null {
  return resolveKnownSenderName(deviceId, { withLocalNickname: false }) as ShareableName | null;
}

/**
 * Wie {@link resolveSenderDisplayName}, liefert aber `null` statt des
 * Platzhalters, wenn nirgends ein Name und keine AL-ID bekannt ist. Verwender,
 * die den Unterschied brauchen, fragen hier statt den übersetzten
 * Platzhalter-Text zu vergleichen.
 *
 * Was ein Verwender dann ANSTELLE des Platzhalters zeigt, ist damit nicht
 * beantwortet: die Geräte-ID ist es seit 1101a nirgends mehr. Ist hier nichts zu
 * holen, gibt es zu diesem Menschen schlicht nichts Anzeigbares.
 */
export function resolveKnownSenderName(
  deviceId: string,
  opts?: { withLocalNickname?: boolean },
): string | null {
  // 732 (Forgejo #70): Mein eigener, lokal vergebener Spitzname schlägt JEDE
  // andere Quelle — auch den Namen, den der Kontakt selbst gesetzt hat. Nur für
  // Namen, die gesendet werden, wird er abgeschaltet
  // ({@link resolveShareableSenderName}) — er ist rein lokal.
  if (opts?.withLocalNickname !== false) {
    const localNick = localContactNickname(deviceId);
    if (localNick) return localNick;
  }
  // 424h/419: Der vom Verwalter im FamilyTab vergebene Name eines verknüpften
  // Kindes liegt NUR im linked_children-Cache — nicht im Kontakt-Eintrag und nicht
  // im geteilten Profil. Ohne diese Quelle zeigte ein eingehender Anruf von einem
  // Kind ohne geteiltes Profil die nackte Geräte-ID. Echter Name (≠ childId,
  // ≠ AL-ID-Fallback) gewinnt; die AL-ID dient weiter unten nur als Notlösung.
  const child = loadLinkedChildren().find((c) => c.childId === deviceId);
  const childName = child?.displayName?.trim();
  const childAlId = child?.alId?.trim() || null;
  if (childName && !isDeviceId(childName) && childName !== childAlId) return childName;
  const contact = loadContacts().find((c) => c.deviceId === deviceId);
  if (contact?.displayName && !isDeviceId(contact.displayName)) return contact.displayName;
  // 711 (Forgejo #59): Der vom Kontakt geteilte Profil-Name kann SELBST die rohe
  // Geräte-ID sein — `identity.displayName` fällt bei namenloser Konto-Erstellung
  // auf die deviceId zurück und reist so durch profile_share. Ein solcher ID-Wert
  // darf NIE als Name durchgereicht werden; der vom Kontakt gesetzte Spitzname
  // (nickname) zählt dagegen als echter Name.
  const shared = getSharedContactProfile(deviceId);
  if (shared?.displayName && !isDeviceId(shared.displayName)) return shared.displayName;
  if (shared?.nickname && !isDeviceId(shared.nickname)) return shared.nickname;
  const chat = loadPersistedChats().find((c) => !c.isGroup && c.id === deviceId);
  if (chat?.name && !isDeviceId(chat.name)) return chat.name;
  // Lesbarere Notlösung vor der rohen Geräte-ID: die hübsche Aregoland-ID.
  if (childAlId) return childAlId;
  if (contact?.alId) return contact.alId;
  // 439k (Forgejo #23): Die rohe Geräte-ID darf nie als Anzeigename in der
  // Menschen-Liste / im Verwalter-Posteingang erscheinen. Existiert nirgends ein
  // Name und keine AL-ID, gibt es keinen anzeigbaren Namen.
  return null;
}

/**
 * Der EIGENE aktuelle Anzeigename — frisch aus dem Identity-Blob (`loadIdentity`),
 * NICHT der evtl. veraltete React-Prop `identity.displayName` (der bleibt bei
 * namenloser Konto-Erstellung auf der rohen Geräte-ID stehen und wird bei einem
 * Profil-Namens-Update in der laufenden Session nicht mitgezogen — 757ae). Fällt
 * der Name auf die Geräte-ID zurück, nimm die AL-ID, sonst „Unbekannt".
 */
export function ownDisplayName(): string {
  return ownKnownDisplayName() ?? i18n.t("menschen.unknownLabel");
}

/**
 * Der EIGENE Name für alles, was gespeichert oder gesendet wird: wie
 * {@link ownKnownDisplayName}, aber `""` statt `null`. Nie {@link ownDisplayName}
 * — der Platzhalter „Unbekannt" wäre beim Empfänger von einem echten Namen nicht
 * mehr zu unterscheiden und würde nie wieder aufgelöst (0.1.60).
 */
export function ownShareableName(): ShareableName {
  return ownKnownDisplayName() ?? NO_NAME;
}

/**
 * 3301 (H5c): the name to send AS the own device `deviceId` — a further
 * identity's (a profile's) nickname, never the page's name; the page's own
 * {@link ownShareableName} for the page's device or none given.
 */
export function ownShareableNameAs(deviceId: string | null | undefined): ShareableName {
  const further = furtherIdentityOfDevice(deviceId);
  if (!further) return ownShareableName();
  // The nickname the person gave the profile — read like a name from the wire.
  const nick = getIdentity(further)?.nickname?.trim();
  return nick && !isDeviceId(nick) ? wireName(nick) : NO_NAME;
}

/**
 * 3510hb: the AL-ID to send AS the own device `deviceId` — a further
 * identity's own AL-ID (none yet → none), never the page's (that would tell
 * the Haus who the profile is); the page's for the page's device or none given.
 */
export function ownAlIdAs(deviceId: string | null | undefined): string | null {
  const further = furtherIdentityOfDevice(deviceId);
  return normalizeAlId(further ? getIdentity(further)?.alId ?? null : loadAlId());
}

/** Wie {@link ownDisplayName}, aber `null` statt Platzhalter, wenn nichts bekannt ist. */
export function ownKnownDisplayName(): ShareableName | null {
  const name = loadIdentity()?.displayName?.trim();
  if (name && !isDeviceId(name)) return name as ShareableName;
  const alId = loadAlId();
  if (alId) return alId as ShareableName;
  return null;
}

/**
 * 4012z: „Name · AL-ID" of the main profile (the join dialog's „Das Haus sieht
 * dein Hauptprofil: …"). Without a name of its own the name IS the AL-ID
 * ({@link ownKnownDisplayName}) — then it stands once, not twice.
 */
export function mainProfileLabel(): string {
  return [...new Set([ownDisplayName(), loadAlId()].filter(Boolean))].join(" · ");
}

/**
 * Anzeigename eines Gruppen-Mitglieds fürs Rendern: das eigene Gerät über
 * {@link ownDisplayName} (der Resolver kennt den eigenen Namen nicht), alle
 * anderen über {@link resolveSenderDisplayName}. NIE die rohe Geräte-ID.
 */
export function resolveMemberName(deviceId: string, myDeviceId: string): string {
  return resolveKnownMemberName(deviceId, myDeviceId) ?? i18n.t("menschen.unknownLabel");
}

/**
 * Wie {@link resolveMemberName}, aber `null` statt Platzhalter, wenn nichts bekannt ist.
 * 3749f: every device of my own account is me — a pin, claim or vote made on
 * my second device carries my name here, not „Unbekannt" (the stranger
 * cascade does not know my own devices).
 */
export function resolveKnownMemberName(deviceId: string, myDeviceId: string): string | null {
  if (deviceId && (deviceId === myDeviceId || loadOwnLinkedDeviceIds().includes(deviceId))) return ownKnownDisplayName();
  return resolveKnownSenderName(deviceId);
}

/**
 * Anzeigename des ABSENDERS einer Gruppen-Nachricht — für die Blase, die
 * Chat-Vorschau, den flüchtigen Hinweis und die System-Benachrichtigung.
 *
 * Eine Gruppen-Nachricht bringt den Namen des Absenders selbst mit
 * (`senderName` auf der Leitung). Der ist aber NICHT verlässlich: bei
 * namenloser Konto-Erstellung fällt `identity.displayName` auf die rohe
 * Geräte-ID zurück (`identity.ts`) und reist so mit — der Empfänger zeigte dann
 * die Kennung als „Name" (Forgejo #98). Die Kennung gehört nie in die
 * Oberfläche (439k/711).
 *
 * Ein Gruppen-Mitglied muss außerdem kein 1:1-Kontakt von mir sein; dann kennt
 * nur die Mitglieder-Liste der Gruppe einen Namen. Reihenfolge darum:
 *
 * 1. eigenes Gerät → der eigene Name ({@link ownKnownDisplayName}),
 * 2. lokal bekannter ECHTER Name ({@link resolveKnownSenderName} — verknüpftes
 *    Kind → Kontakt → geteiltes Profil → Chat-Eintrag),
 * 3. der mitgereiste `senderName`, sofern er keine Geräte-ID ist,
 * 4. das Gruppen-Mitglieder-Profil (`aregoland_group_members`),
 * 5. die lesbare AL-ID als Notlösung,
 * 6. „Unbekannt".
 *
 * Die AL-ID (Schritt 5) steht bewusst HINTER Leitung und Mitglieder-Liste:
 * `resolveKnownSenderName` gibt sie schon zurück, wenn sonst nichts bekannt ist
 * — ein echter Name aus der Gruppe ist aber besser als eine Kennung.
 */
/**
 * 2038 — HAT DIESES GERÄT SCHON EINE ZEILE ZU DIESEM MENSCHEN?
 *
 * Die Frage, an der Card 0.1.68 entscheidet, ob ein Grund aus einem
 * ABGELEHNTEN Paket überhaupt auf den Schirm darf: von jemandem, mit dem hier
 * schon eine Zeile steht, ja — von einem Fremden nichts, sonst wäre das ein Weg,
 * über ein kaputtes Paket zwei frei gewählte Zeilen bei einem anderen Menschen
 * zu setzen (**S13**).
 *
 * „Eine Zeile" ist genau das, was {@link resolveKnownSenderName} kennt und was
 * KEINE Notlösung ist: verknüpftes Kind, Kontakt, geteiltes Profil, Chat-Eintrag
 * — nicht die AL-ID, die dieselbe Kaskade auch für wildfremde Absender liefert.
 * Die Bedingung steht hier und nicht an den zwei Verwendern, damit sie nicht
 * auseinanderläuft (**A22**); es ist dieselbe Unterscheidung, die
 * {@link resolveGroupSenderName} eine Zeile tiefer für den Namen trifft.
 */
export function hasLocalRowFor(deviceId: string): boolean {
  if (!deviceId) return false;
  const local = resolveKnownSenderName(deviceId);
  if (!local) return false;
  return local !== resolveContactAlId(deviceId);
}

export function resolveGroupSenderName(args: {
  groupId: string;
  senderDeviceId: string;
  /** Der auf der Leitung mitgereiste Name des Absenders (ungeprüft). */
  wireName?: string;
  /** Eigene Geräte-ID — die Selbst-Auflösung kennt der Resolver sonst nicht. */
  myDeviceId?: string | null;
}): string {
  const { groupId, senderDeviceId, wireName, myDeviceId } = args;
  if (senderDeviceId && myDeviceId && senderDeviceId === myDeviceId) {
    return ownDisplayName();
  }
  const alId = senderDeviceId ? resolveContactAlId(senderDeviceId) : null;
  const local = senderDeviceId ? resolveKnownSenderName(senderDeviceId) : null;
  // Ein echter Name gewinnt sofort; die AL-ID hebt sich der Resolver für unten auf.
  if (local && local !== alId) return local;
  const wire = wireName?.trim();
  if (wire && !isDeviceId(wire) && wire !== senderDeviceId) return wire;
  const member = groupId && senderDeviceId
    ? loadGroupMembers(groupId).find((m) => m.deviceId === senderDeviceId)?.displayName?.trim()
    : undefined;
  if (member && !isDeviceId(member) && member !== senderDeviceId) return member;
  if (local) return local; // = die AL-ID, lesbarer als gar nichts
  return i18n.t("menschen.unknownLabel");
}

/**
 * Anzeigename eines Gegenübers, zu dem ein Datensatz einen mitgereisten
 * Namens-SCHNAPPSCHUSS trägt — Termin-Anfrage, Antwort, Einladung, Outbox-
 * Eintrag. Diese Fassung ist die TEILBARE (ohne meinen lokalen Spitznamen),
 * gedacht für Werte, die gespeichert oder gesendet werden.
 *
 * Der Schnappschuss ist nicht verlässlich: er kann leer sein (namenloses Konto)
 * oder selbst die rohe Geräte-Kennung tragen (Gegenseite auf altem Stand, vor
 * 961). Beides darf nie als Name auf dem Schirm landen (439k/711/1101a), darum
 * fällt die Auflösung dann auf die übliche Kaskade zurück:
 * Kontakt → geteiltes Profil → Chat-Eintrag → AL-ID → „Unbekannt".
 *
 * Aufgelöst wird beim RENDERN, nicht beim Empfang — so bekommt auch ein alter
 * Datensatz einen später gelernten Namen (gleiche Linie wie `invitedMemberName`
 * im Alltag).
 */
export function resolvePeerName(deviceId: string, wireName?: string): ShareableName {
  // 2944c #2: ein gespeicherter Schnappschuss kann aus der Zeit vor der
  // Eingangs-Prüfung stammen — ein Objekt statt Text liess `.trim()` werfen
  // und mit ihm den ganzen Kalender.
  const snapshot = typeof wireName === "string" ? wireName.trim() : "";
  // 3336: ein Schnappschuss, der nur die AL-ID ist (Kontakt ohne Namen beim
  // Anlegen, Einladung von damals), ist kein Name — er schlüge sonst den
  // inzwischen geteilten echten Namen. Die Kaskade endet ohnehin bei der AL-ID.
  if (snapshot && snapshot !== deviceId && !isDeviceId(snapshot) && snapshot !== resolveContactAlId(deviceId)) {
    return snapshot as ShareableName;
  }
  return resolveShareableSenderName(deviceId);
}

/**
 * 3301dr: a Haus member's name for text that TRAVELS (the „Rolle geändert"
 * announcement): the send cascade of {@link resolvePeerName}, and before
 * „Unbekannt" the AL-ID the roster carries — the same last readable answer
 * the member list gives (`memberNameInfo`). Without it the post read
 * „Unbekannt hat die Rolle … erhalten" while the list showed the member's
 * AL-ID. Never my local nickname: the post goes to everyone in the house.
 */
export function resolveMemberShareableName(member: { deviceId: string; displayName?: ShareableName; alId?: string }): ShareableName {
  const named = resolvePeerName(member.deviceId, member.displayName);
  if (named !== i18n.t("menschen.unknownLabel")) return named;
  const alId = typeof member.alId === "string" ? member.alId.trim() : "";
  return alId ? wireName(alId) : named;
}

/**
 * Anzeige-Fassung von {@link resolvePeerName}: mein eigener lokaler Spitzname
 * gewinnt (732, Forgejo #70 — „mein Eintrag soll angezeigt werden, nicht was der
 * Kontakt bei sich hat"). Nur für Text, der auf dem Bildschirm landet — nie für
 * Werte, die gespeichert oder gesendet werden.
 */
export function resolvePeerLabel(deviceId: string, wireName?: string): string {
  const myNick = localContactNickname(deviceId);
  if (myNick) return myNick;
  const named = resolvePeerName(deviceId, wireName);
  // 2837e: ein Gruppen-Mitglied, das kein Kontakt ist und keinen Namen
  // mitschickt (die Zusage zu einem Kreis-Termin), stand als „Unbekannt" da,
  // obwohl die Mitglieder-Liste der gemeinsamen Gruppe seinen Namen kennt. Der
  // Listen-Name schlägt die Notlösungen — AL-ID und Platzhalter — wie in
  // {@link resolveGroupSenderName}; ein echter Name bleibt vorn.
  if (named !== i18n.t("menschen.unknownLabel") && named !== resolveContactAlId(deviceId)) return named;
  return groupRosterNameOf(deviceId) ?? named;
}

/**
 * 439j: Resolves the readable Aregoland-ID (AL-ID) for a peer given its raw
 * device-ID, looking it up in the locally known stores (linked children →
 * contacts). Returns null when no AL-ID is known — callers then show a
 * placeholder instead of the raw device-ID, which must never surface as a
 * user-facing identity (Forgejo #23).
 */
export function resolveContactAlId(deviceId: string): string | null {
  const childAlId = loadLinkedChildren().find((c) => c.childId === deviceId)?.alId?.trim();
  if (childAlId) return childAlId;
  const contactAlId = loadContacts().find((c) => c.deviceId === deviceId)?.alId?.trim();
  if (contactAlId) return contactAlId;
  return null;
}

/**
 * 363z: Resolves the best human-readable name for an incoming contact request
 * (or any peer carrying an own `displayName` candidate). The sender's own name
 * wins — unless it is just the bare Aregoland-ID (nameless/throwaway account),
 * in which case we fall back to locally known names (contact store → shared
 * profile → chat entry) via {@link resolveSenderDisplayName}. The raw ID is only
 * surfaced when no name exists anywhere (Aras 363z: „ID nur dann wenn keine
 * Vorname/Name/Spitzname vorhanden ist").
 *
 * 732 (Forgejo #70): Habe ich zu der Kennung selbst einen lokalen Spitznamen
 * hinterlegt, gewinnt er auch hier vor dem mitgeschickten Selbst-Namen — sonst
 * bliebe der Anfrage-Eintrag in der Menschen-Liste die einzige Stelle, die
 * meinen eigenen Namen übergeht (er wird dort direkt gebaut und läuft nicht
 * durch die Überlagerung in `buildMenschenEntries`).
 */
export function resolveContactRequestName(req: {
  deviceId: string;
  displayName?: string;
}): string {
  return resolveKnownContactRequestName(req) ?? i18n.t("menschen.unknownLabel");
}

/**
 * Wie {@link resolveContactRequestName}, liefert aber `null` statt des
 * Platzhalters, wenn nirgends ein Name zu holen ist. Dieselbe Aufteilung wie
 * {@link resolveSenderDisplayName} / {@link resolveKnownSenderName}, und aus
 * demselben Grund: wer den Unterschied braucht, fragt hier, statt den
 * uebersetzten Platzhalter-Text zu vergleichen (der ist in 27 Sprachen ein
 * anderer).
 *
 * Die Kette steht bewusst nur EINMAL da: `resolveContactRequestName` ruft
 * diese Funktion und haengt nur den Platzhalter an. Zwei Fassungen derselben
 * Reihenfolge laufen beim naechsten Umbau auseinander, und die eine bliebe
 * dann still auf Aras' alter Regel stehen.
 *
 * Wer `null` bekommt, zeigt NICHT die rohe Geraete-Kennung — die ist seit
 * 1101a nirgends mehr ein Name (Fall C, 1714bt).
 */
export function resolveKnownContactRequestName(req: {
  deviceId: string;
  displayName?: string;
}): string | null {
  const localNick = localContactNickname(req.deviceId);
  if (localNick) return localNick;
  // 2943 C12: a wire name that is itself a device id is no name (1101a) —
  // whoever's id it is, it must not stand in the request as one.
  if (typeof req.displayName === 'string' && req.displayName.trim() && req.displayName !== req.deviceId && !isDeviceId(req.displayName.trim())) {
    return req.displayName.trim().slice(0, 100);
  }
  return resolveKnownSenderName(req.deviceId);
}

/** Extracts the Aregoland-ID of the peer from a Room-ID (myId:peerId, sorted). */
export function getPeerIdFromRoomId(roomId: string, myId: string | null | undefined): string | null {
  if (!myId || !roomId.includes(':')) return null;
  const parts = roomId.split(':');
  return parts.find((p) => p !== myId) ?? null;
}

/**
 * Multi-Device Phase 4 (Aufgabe 506): mappt eine Transport-Room-ID auf die
 * KANONISCHE Room-ID des Kontakts. Jedes Gerät eines Kontakts bildet mit mir eine
 * eigene Pair-Room (`deriveRoomId(myId, geräteId)`). Damit alle Geräte EINES
 * Kontakts in DERSELBEN Unterhaltung landen (Aras sieht einen Chat, egal von
 * welchem Gerät der Kontakt schreibt), wird ein Absender-Gerät, das nicht der
 * bekannten Kontakt-ID entspricht, aber im geteilten Geräte-Roster eines bekannten
 * Kontakts steht, auf die Room-ID dieses Kontakts (sein bekanntes Gerät) normiert.
 *
 * Für direkte Kontakte und echte Unbekannte bleibt die Room-ID unverändert — der
 * Ein-Geräte-Pfad verhält sich exakt wie bisher (keine Regression).
 */
export function resolveCanonicalRoomId(roomId: string, myId: string | null | undefined): string {
  if (!myId) return roomId;
  const peerId = getPeerIdFromRoomId(roomId, myId);
  if (!peerId) return roomId;
  // 4703w: first the proven person index — the one the Menschen list groups
  // by: a person's device is its main device, else its smallest id. With two
  // contact entries of one person (measured: Aras' phone and PC on Emma's
  // phone, the phone's roster there older than the PC) the roster lookup below
  // sent each device to the OTHER's chat — every PC message opened a second
  // chat. Only a stored contact counts, and only proven sources: a claim moves
  // no chat.
  try {
    const personId = buildPersonIndex({ provenOnly: true }).personIdOf(peerId);
    if (personId !== peerId && loadContacts().some((c) => c.deviceId === personId)) return deriveRoomId(myId, personId);
    if (personId === peerId && loadContacts().some((c) => c.deviceId === peerId)) return roomId;
  } catch { /* no index (core not up yet): the roster lookup decides */ }
  const contactDeviceId = findContactByDevice(peerId);
  if (contactDeviceId && contactDeviceId !== peerId) return deriveRoomId(myId, contactDeviceId);
  return roomId;
}

/**
 * 1188: Returns per-recipient pair-room addressing for a group member list
 * (skipping the sender itself).
 *
 * 2943 (Tile 4 audit K5): and skipping members I blocked (card 4.60). They stay
 * in the member list — blocking is mine, not the group's — but nothing of mine
 * goes to them: no message, no file, no event, and so no queue entry and no
 * wake-up either.
 */
export function buildGroupRecipients(
  myDeviceId: string,
  members: GroupMember[],
): Array<{ deviceId: string; roomId: string }> {
  return members
    .filter((m) => m.deviceId !== myDeviceId && !isBlocked(m.deviceId))
    .map((m) => ({
      deviceId: m.deviceId,
      roomId: deriveRoomId(myDeviceId, m.deviceId),
    }));
}

/**
 * 3495: the recipients of what I SAY in a group — a message or a file. As
 * {@link buildGroupRecipients}, and without my own other devices: a member
 * entry is the person's id, so my own entry can be my phone while I write on
 * the PC. Sent there, the phone woke with „Neue Nachricht" for my own message
 * (Aras, 3495a). My devices get what I said through the own-device mirror
 * (row `group-message`, pot `chat_message`).
 */
export function buildGroupContentRecipients(
  myDeviceId: string,
  members: GroupMember[],
): Array<{ deviceId: string; roomId: string }> {
  return buildGroupRecipients(myDeviceId, members).filter((r) => !isOwnContactPeer(r.deviceId));
}

/**
 * 4.9 Hardlock: intercepts an incoming request from a stranger when the current
 * account is a child under FSK 12 (2943ai; was 16 before). Returns true if the request was intercepted
 * (caller should stop processing); false means continue normal flow (adults,
 * FSK-12+ children, known senders, and stranger requests the P2P/Inbox-receiver
 * already let through with unknown_policy=allow run the normal path — the entry
 * shows up with an „Unbekannt" marker in the people list, see 4.12).
 *
 * Gated auf {@link isChildStrangerScreened} (Kind unter FSK 12). 2943ai: ein
 * selbst-bestimmtes Kind ab 12 bekommt Fremde direkt, wie Kontaktanfragen.
 *
 * 302: The child device keeps NO local inbox. Instead it forwards the request to
 * the guardian devices over the already-authenticated inbox WebSocket (Bridge);
 * the server fans it out to all guardian devices (online WS + offline catch-up),
 * so the guardian sees it cross-device in FamilyTab and can accept/reject — on
 * whichever device. Fail-closed stays intact: without the signed guardian
 * approval (`child_contact_approved`) no contact gets through, and the stranger
 * never reaches the child.
 *
 * 812h (Weg B): This still holds — the stranger request is delivered best-effort
 * and is NOT queued locally when it can't go out. The child device deliberately
 * keeps no stranger plaintext waiting for delivery (302). Only the child's OWN
 * notifications (decision, calendar, cloud) wait in the local outbox
 * (`guardian-relay-outbox.ts`); the stranger's name and text never do.
 */
export function routeStrangerForChildLock(args: {
  senderId: string;
  senderName: ShareableName;
  myId: string;
  request:
    | { kind: 'message'; preview: string }
    | { kind: 'call'; callKind: 'audio' | 'video' };
  publicKeyJwk?: JsonWebKey;
}): boolean {
  if (!isChildStrangerScreened()) return false;
  // 3404i (Aras 3404f): the guardian switched „Nachrichten von Unbekannten" off
  // — the stranger is intercepted and goes nowhere: not to the guardian, not
  // into this device. The callers acknowledge it as never filed, so the sender
  // sees an ordinary delivery and learns nothing.
  if (isChildStrangersOff()) return true;
  // 2943cz: what the guardian approves must arrive complete at the child — the
  // child saves the contact only with its key, and a name frozen as „Unbekannt"
  // stays „Unbekannt" for good (0.1.60). The message and call paths had
  // neither: the key comes from the self-certified id handshake, the name from
  // what this device knows (a shared group roster included), else none.
  const placeholder = i18n.t("menschen.unknownLabel");
  const given = typeof args.senderName === "string" && args.senderName.trim() && args.senderName !== placeholder && !isDeviceId(args.senderName.trim())
    ? args.senderName
    : null;
  const name = given
    ?? resolveKnownShareableName(args.senderId)
    // Roster and handshake names are snapshots read off the wire — `wireName`.
    ?? (groupRosterNameOf(args.senderId) !== null ? wireName(groupRosterNameOf(args.senderId)) : null)
    ?? (getLearnedIdentityName(args.senderId) !== null ? wireName(getLearnedIdentityName(args.senderId)) : null)
    ?? NO_NAME;
  forwardStrangerRequestToGuardians({
    fromDeviceId: args.senderId,
    fromDisplayName: name,
    fromPublicKeyJwk: args.publicKeyJwk ?? getLearnedIdentityKey(args.senderId) ?? undefined,
    kind: args.request.kind,
    preview: args.request.kind === 'message' ? args.request.preview : undefined,
  });
  return true;
}
