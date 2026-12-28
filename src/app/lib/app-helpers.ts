/**
 * Pure helpers used by App.tsx and its extracted hooks.
 * No React, no module-side-effects.
 */

import { isChildStrangerScreened, isChildStrangersOff } from "@/app/lib/child-lock";
import { forwardStrangerRequestToGuardians } from "@/app/lib/parent-inbox";
import { loadGroupMembers, groupRosterNameOf, type GroupMember } from "@/app/lib/menschen-group-members";
import { getLearnedIdentityKey, getLearnedIdentityName } from "@/app/lib/learned-identity-keys";
import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { getContactNote } from "@/app/lib/contact-notes";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { getSharedContactProfile } from "@/app/lib/shared-contact-profiles";
import { loadPersistedChats } from "@/app/lib/chats";
import { loadLinkedChildren, ownChildGivenName } from "@/app/lib/guardian-children";
import { loadIdentity, loadAlId, normalizeAlId } from "@/app/auth/identity";
import i18n from "@/i18n/i18n";
import { type ShareableName } from "@/app/lib/shareable-name";
import { defaultPushEnabled } from "@/app/lib/notif-settings";
import { readLocal } from "@/app/lib/local-store";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { getIdentity } from "@/app/lib/identities/registry";
import { isOwnContactPeer } from "@/app/lib/contact-added-notice";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4931c: the name cascades, the rooms, the recipients and the child lock's
 * routing are the core's (card App part `names`, `core/src/cards/app/app_names.rs`,
 * card 0 0.134.8). A question names the facts it still needs; they are read
 * here from the stores ({@link FACTS}) and the question goes again. Here stay
 * the store reads, the „Unbekannt" text, the AL-ID's shape and the forward.
 */
type Facts = Record<string, unknown>;
const NAMES_MAX_ROUNDS = 10;

export function namesAsk<T>(q: string, a: Record<string, unknown>, read: (fact: string) => unknown): T {
  const f: Facts = {};
  for (let round = 0; round < NAMES_MAX_ROUNDS; round++) {
    let out: { v?: T; need?: string[] };
    try {
      out = JSON.parse(queryCard<string>(CoreCard.App, { names: { q, a: JSON.stringify({ ...a, f }) } }));
    } catch (err) {
      // A broken record throws as the web's own code threw on it.
      const m = err instanceof Error ? /\bTypeError: (.*)$/s.exec(err.message) : null;
      if (m) throw new TypeError(m[1]);
      throw err;
    }
    if (!out.need) return out.v as T;
    for (const name of out.need) f[name] = read(name) ?? null;
  }
  throw new Error(`names: ${q} asked for facts without end`);
}

/** The facts about one device the name cascades read. */
export function deviceFacts(id: string): (fact: string) => unknown {
  return (fact) => {
    switch (fact) {
      case "nick": return getContactNote(id);
      case "child": { const c = loadLinkedChildren().find((x) => x.childId === id); return c ? { displayName: c.displayName, alId: c.alId } : null; }
      case "contact": { const c = loadContacts().find((x) => x.deviceId === id); return c ? { displayName: c.displayName, alId: c.alId } : null; }
      case "shared": { const p = getSharedContactProfile(id); return p ? { displayName: p.displayName, nickname: p.nickname } : null; }
      case "chat": return loadPersistedChats().filter((c) => c.id === id).map((c) => ({ isGroup: c.isGroup, name: c.name }));
      case "identityName": return loadIdentity()?.displayName;
      case "alId": return loadAlId();
      case "ownDevices": return loadOwnLinkedDeviceIds();
      case "further": return furtherIdentityOfDevice(id);
      case "furtherNick": { const f = furtherIdentityOfDevice(id); return f ? getIdentity(f)?.nickname : null; }
      case "furtherAlId": { const f = furtherIdentityOfDevice(id); return f ? getIdentity(f)?.alId : null; }
      case "roster": return groupRosterNameOf(id);
      case "learned": return getLearnedIdentityName(id);
      case "deviceRoster": return findContactByDevice(id);
      case "givenName": return ownChildGivenName(id);
      case "screened": return isChildStrangerScreened();
      case "strangersOff": return isChildStrangersOff();
      default: throw new Error(`names: no fact ${fact}`);
    }
  };
}

const unknownLabel = (): string => i18n.t("menschen.unknownLabel");

export function readNotifSettings() {
  return namesAsk<{ push: boolean; messages: boolean; calls: boolean; sounds: boolean } & Record<string, unknown>>("notif", { push: defaultPushEnabled(), stored: readLocal('aregoland_notifications') }, deviceFacts(""));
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
  return namesAsk<string>("nick", { id: deviceId }, deviceFacts(deviceId));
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
  return resolveKnownSenderName(deviceId) ?? unknownLabel();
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
  return resolveKnownShareableName(deviceId) ?? (unknownLabel() as ShareableName);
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
  return namesAsk<string | null>("known", { id: deviceId, noNick: opts?.withLocalNickname === false }, deviceFacts(deviceId));
}

/**
 * Der EIGENE aktuelle Anzeigename — frisch aus dem Identity-Blob (`loadIdentity`),
 * NICHT der evtl. veraltete React-Prop `identity.displayName` (der bleibt bei
 * namenloser Konto-Erstellung auf der rohen Geräte-ID stehen und wird bei einem
 * Profil-Namens-Update in der laufenden Session nicht mitgezogen — 757ae). Fällt
 * der Name auf die Geräte-ID zurück, nimm die AL-ID, sonst „Unbekannt".
 */
export function ownDisplayName(): string {
  return ownKnownDisplayName() ?? unknownLabel();
}

/**
 * Der EIGENE Name für alles, was gespeichert oder gesendet wird: wie
 * {@link ownKnownDisplayName}, aber `""` statt `null`. Nie {@link ownDisplayName}
 * — der Platzhalter „Unbekannt" wäre beim Empfänger von einem echten Namen nicht
 * mehr zu unterscheiden und würde nie wieder aufgelöst (0.1.60).
 */
export function ownShareableName(): ShareableName {
  return namesAsk<ShareableName>("ownShareable", {}, deviceFacts(""));
}

/**
 * 3301 (H5c): the name to send AS the own device `deviceId` — a further
 * identity's (a profile's) nickname, never the page's name; the page's own
 * {@link ownShareableName} for the page's device or none given.
 */
export function ownShareableNameAs(deviceId: string | null | undefined): ShareableName {
  return namesAsk<ShareableName>("ownAs", { id: deviceId ?? null }, deviceFacts(deviceId ?? ""));
}

/**
 * 3510hb: the AL-ID to send AS the own device `deviceId` — a further
 * identity's own AL-ID (none yet → none), never the page's (that would tell
 * the Haus who the profile is); the page's for the page's device or none given.
 */
export function ownAlIdAs(deviceId: string | null | undefined): string | null {
  return normalizeAlId(namesAsk<unknown>("ownAlIdAs", { id: deviceId ?? null }, deviceFacts(deviceId ?? "")));
}

/** Wie {@link ownDisplayName}, aber `null` statt Platzhalter, wenn nichts bekannt ist. */
export function ownKnownDisplayName(): ShareableName | null {
  return namesAsk<ShareableName | null>("ownKnown", {}, deviceFacts(""));
}

/**
 * 4012z: „Name · AL-ID" of the main profile (the join dialog's „Das Haus sieht
 * dein Hauptprofil: …"). Without a name of its own the name IS the AL-ID
 * ({@link ownKnownDisplayName}) — then it stands once, not twice.
 */
export function mainProfileLabel(): string {
  return namesAsk<string>("mainLabel", { unknown: unknownLabel() }, deviceFacts(""));
}

/**
 * Anzeigename eines Gruppen-Mitglieds fürs Rendern: das eigene Gerät über
 * {@link ownDisplayName} (der Resolver kennt den eigenen Namen nicht), alle
 * anderen über {@link resolveSenderDisplayName}. NIE die rohe Geräte-ID.
 */
export function resolveMemberName(deviceId: string, myDeviceId: string): string {
  return resolveKnownMemberName(deviceId, myDeviceId) ?? unknownLabel();
}

/**
 * Wie {@link resolveMemberName}, aber `null` statt Platzhalter, wenn nichts bekannt ist.
 * 3749f: every device of my own account is me — a pin, claim or vote made on
 * my second device carries my name here, not „Unbekannt" (the stranger
 * cascade does not know my own devices).
 */
export function resolveKnownMemberName(deviceId: string, myDeviceId: string): string | null {
  return namesAsk<string | null>("memberKnown", { id: deviceId, me: myDeviceId }, deviceFacts(deviceId));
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
  return namesAsk<boolean>("hasLocalRow", { id: deviceId }, deviceFacts(deviceId));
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
  const read = deviceFacts(senderDeviceId);
  return namesAsk<string>("groupSender", { id: senderDeviceId, groupId, wire: wireName, me: myDeviceId ?? null, unknown: unknownLabel() }, (fact) => {
    if (fact !== "member") return read(fact);
    const m = loadGroupMembers(groupId).find((x) => x.deviceId === senderDeviceId);
    return m ? { displayName: m.displayName } : null;
  });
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
  return namesAsk<ShareableName>("peerName", { id: deviceId, wire: wireName, unknown: unknownLabel() }, deviceFacts(deviceId));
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
  return namesAsk<ShareableName>("memberShareable", { id: member.deviceId, wire: member.displayName, alId: member.alId, unknown: unknownLabel() }, deviceFacts(member.deviceId));
}

/**
 * Anzeige-Fassung von {@link resolvePeerName}: mein eigener lokaler Spitzname
 * gewinnt (732, Forgejo #70 — „mein Eintrag soll angezeigt werden, nicht was der
 * Kontakt bei sich hat"). Nur für Text, der auf dem Bildschirm landet — nie für
 * Werte, die gespeichert oder gesendet werden.
 */
export function resolvePeerLabel(deviceId: string, wireName?: string): string {
  return namesAsk<string>("peerLabel", { id: deviceId, wire: wireName, unknown: unknownLabel() }, deviceFacts(deviceId));
}

/**
 * 6328: a group member as the group profile shows it — the shared label
 * (`resolvePeerLabel`), never the stored wire name raw; a member without a
 * profile name would read as an empty line.
 */
export function groupMemberLabel(m: { deviceId: string; displayName?: string }): string {
  return resolvePeerLabel(m.deviceId, m.displayName);
}

/**
 * 439j: Resolves the readable Aregoland-ID (AL-ID) for a peer given its raw
 * device-ID, looking it up in the locally known stores (linked children →
 * contacts). Returns null when no AL-ID is known — callers then show a
 * placeholder instead of the raw device-ID, which must never surface as a
 * user-facing identity (Forgejo #23).
 */
/**
 * 4477t: the contact detail's name (card 4 4.23, 442/4133) — the core's
 * (`names` `detailName`): what the contact shares, else [rowName] when it is a
 * name and not the AL-ID, else the name I gave my own child, the AL-ID,
 * „Unbekannt". Never the device id.
 */
export function resolveContactDetailName(deviceId: string, rowName: string | undefined): string {
  return namesAsk<string>("detailName", { id: deviceId, name: rowName ?? null, unknown: i18n.t("menschen.unknownLabel") }, deviceFacts(deviceId));
}

export function resolveContactAlId(deviceId: string): string | null {
  return namesAsk<string | null>("contactAlId", { id: deviceId }, deviceFacts(deviceId));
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
  alId?: string | null;
}): string {
  return resolveKnownContactRequestName(req) ?? unknownLabel();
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
  /** 6958: the AL-ID the request (code, link) brought — the name when nothing else names the person. */
  alId?: string | null;
}): string | null {
  return namesAsk<string | null>("requestKnown", { id: req.deviceId, displayName: req.displayName, alId: normalizeAlId(req.alId) }, deviceFacts(req.deviceId));
}

/**
 * 6958: is the name a request shows the sender's own word — not one I gave the
 * person and not one this device knows anyway? It is when the name falls away
 * or changes without the sent one.
 */
export function senderNamedRequest(req: { deviceId: string; displayName?: string; alId?: string | null }): boolean {
  return resolveKnownContactRequestName(req) !== resolveKnownContactRequestName({ deviceId: req.deviceId, alId: req.alId });
}

/** Extracts the Aregoland-ID of the peer from a Room-ID (myId:peerId, sorted). */
export function getPeerIdFromRoomId(roomId: string, myId: string | null | undefined): string | null {
  return namesAsk<string | null>("peerFromRoom", { room: roomId, me: myId ?? null }, deviceFacts(""));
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
  let peer: string | null | undefined;
  const peerOf = () => (peer ??= getPeerIdFromRoomId(roomId, myId) ?? "");
  return namesAsk<string>("canonicalRoom", { room: roomId, me: myId ?? null }, (fact) => {
    if (fact === "person") {
      // No index (core not up yet): the roster lookup decides.
      try { return buildPersonIndex({ provenOnly: true }).personIdOf(peerOf()); } catch { return null; }
    }
    if (fact === "contactIds") { try { return loadContacts().map((c) => c.deviceId); } catch { return []; } }
    return deviceFacts(peerOf())(fact);
  });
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
  return namesAsk("groupRecipients", { me: myDeviceId, members: members.map((m) => ({ deviceId: m.deviceId })) }, (fact) => {
    if (fact === "blocked") return members.map((m) => m.deviceId !== myDeviceId && isBlocked(m.deviceId));
    throw new Error(`names: no fact ${fact}`);
  });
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
  return namesAsk("contentRecipients", { me: myDeviceId, members: members.map((m) => ({ deviceId: m.deviceId })) }, (fact) => {
    if (fact === "blocked") return members.map((m) => m.deviceId !== myDeviceId && isBlocked(m.deviceId));
    if (fact === "ownPeer") return members.map((m) => m.deviceId !== myDeviceId && !isBlocked(m.deviceId) && isOwnContactPeer(m.deviceId));
    throw new Error(`names: no fact ${fact}`);
  });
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
  const route = namesAsk<boolean | { name: ShareableName }>("childLock", { id: args.senderId, senderName: args.senderName, unknown: unknownLabel() }, deviceFacts(args.senderId));
  if (typeof route === "boolean") return route;
  forwardStrangerRequestToGuardians({
    fromDeviceId: args.senderId,
    fromDisplayName: route.name,
    fromPublicKeyJwk: args.publicKeyJwk ?? getLearnedIdentityKey(args.senderId) ?? undefined,
    kind: args.request.kind,
    preview: args.request.kind === 'message' ? args.request.preview : undefined,
  });
  return true;
}
