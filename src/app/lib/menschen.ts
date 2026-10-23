/** Menschen-Aktivitätsmodell — vereinte Liste aus Chats, Anruf-Log und Kontakten (siehe Aufgabe 1021a). */

import { loadContacts, loadBlocked } from "@/app/auth/contacts";
import { loadContactCategories } from "@/app/lib/contact-categories";
import { isDeviceId } from "@/app/auth/crypto";
import { loadIdentity } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { looksLikeInternalControlText } from "@/app/lib/internal-control-types";
import { loadCallLog, getCallsSeenAt, type CallLogEntry } from "@/app/lib/calls";
import { loadPersistedChats, type PersistedChat } from "@/app/lib/chats";
import type { SpaceTextColor } from "@/app/lib/space-text-color";
import { filterEntriesForChildLock } from "@/app/lib/child-lock";
import { loadFloatingRoomEntries } from "@/app/lib/menschen-rooms";
import { loadSharedContactProfiles, loadDeletedAccountContacts } from "@/app/lib/shared-contact-profiles";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { contactRequestEntryId, loadContactRequests } from "@/app/lib/contact-requests";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { localContactNickname, resolveContactRequestName, resolveSenderDisplayName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { loadContactShares } from "@/app/lib/contact-shares";
import { loadPendingShares } from "@/app/lib/share-consent";
import { buildPersonIndex, type PersonIndex } from "@/app/lib/person-identity";
import i18n from "@/i18n/i18n";
import { sortByMode } from "@/app/lib/menschen-tabs";

// 2943: no "group" — groups have not been rows of this list for a long time
// (no builder ever made one); the kind only kept dead branches alive.
export type MenschenKind = "person" | "room";

export interface MenschenLastActivity {
  type: "message" | "call";
  timestamp: number;
  preview?: string;
  callKind?: "audio" | "video";
  callDuration?: number | null;
  missed?: boolean;
}

export interface MenschenEntry {
  id: string;
  kind: MenschenKind;
  avatar: string;
  name: string;
  lastActivity?: MenschenLastActivity;
  unreadCount: number;
  missedCallCount: number;
  /** Kategorien aus aregoland_contact_categories (nur bei kind === 'person'). */
  categories?: string[];
  /** Timestamp des letzten Anrufs (egal welche Richtung). 0 wenn nie angerufen. */
  lastCallAt: number;
  /** roomId wenn kind === 'room' */
  roomId?: string;
  /** Bei kind="room": Channel-Id der letzten Aktivität (zur Navigation). */
  roomChannelId?: string;
  /** Bei kind="room": Avatar-Farb-Klassen (Tailwind gradient) für Fallback. */
  roomColor?: string;
  /**
   * Bei kind="room": vom Haus gewählte Schriftfarbe auf seiner Farb-Fläche
   * (0.1.42). Fehlt sie, bleibt der Avatar bei Weiß wie bisher.
   */
  roomTextColor?: SpaceTextColor;
  /** 3301 (U4): the own further identity this conversation is under (its row id ends `@<identity>`). */
  identityId?: string;
  /** 343a: Eintrag ist eine eingehende Kontakt-Anfrage (noch nicht beantwortet). */
  contactRequest?: boolean;
  /** 343b: Eintrag ist eine eingehende Kontakt-Empfehlung („Teilen", noch offen). */
  contactShare?: boolean;
  /** 864: Absender hat ≥1 offene Freigabe an dich (Liste/Aufgabe/… — noch nicht angenommen). */
  pendingShare?: boolean;
  /**
   * 2758 (0.1.74): the row stands for a child's contact-scan Bitte to its
   * guardians — the person has no row otherwise. Built by the screen from
   * `guardian-bitten.ts` ({@link guardianBitteEntry}), never by this file's
   * list, so the child-lock filter does not take it away.
   */
  guardianBitte?: boolean;
  /**
   * 3641g: the person deleted their account („Gelöschtes Konto"). Such a row
   * offers „Entfernen" instead of „Blockieren" — nobody is left to block.
   */
  deletedAccount?: boolean;
}

/**
 * 2758 (0.1.74 → 0.1.73): the Menschen row of a child's contact-scan Bitte.
 * It sorts by the moment the child asked, like any activity.
 */
export function guardianBitteEntry(b: { deviceId: string; displayName: string; askedAt: number }): MenschenEntry {
  return {
    id: b.deviceId,
    kind: "person",
    avatar: "",
    name: resolvePeerLabel(b.deviceId, b.displayName),
    unreadCount: 0,
    missedCallCount: 0,
    lastCallAt: 0,
    lastActivity: { type: "message", timestamp: b.askedAt },
    guardianBitte: true,
  };
}

/** Only for 1:1 chats — group chats are skipped by the caller (1039e). */
function chatToEntry(chat: PersistedChat): MenschenEntry {
  return {
    id: chat.id,
    ...(chat.identityId ? { identityId: chat.identityId } : {}),
    kind: "person", // 2943 (K LOW 9): was `isGroup ? "group" : …`, never reached
    avatar: chat.avatarUrl ?? "",
    name: chat.name,
    unreadCount: chat.unreadCount,
    missedCallCount: 0,
    lastCallAt: 0,
    lastActivity: {
      type: "message",
      timestamp: chat.sortKey,
      preview: chat.lastMessage,
    },
  };
}

function applyCallToEntry(entry: MenschenEntry, call: CallLogEntry, seenAt: number): void {
  // 1201: Verpasste Anrufe nur zählen, wenn sie noch nicht gesehen wurden
  // (Chat noch nicht seitdem geöffnet). seenAt = 0 wenn nie gesehen.
  if (call.direction === "missed" && call.timestamp > seenAt) entry.missedCallCount += 1;
  if (call.timestamp > entry.lastCallAt) entry.lastCallAt = call.timestamp;

  const currentTs = entry.lastActivity?.timestamp ?? 0;
  if (call.timestamp > currentTs) {
    entry.lastActivity = {
      type: "call",
      timestamp: call.timestamp,
      callKind: call.callType,
      callDuration: call.durationSeconds,
      missed: call.direction === "missed",
    };
  }
}

/** Baut die unsortierte Liste aller bekannten Menschen-Einträge. */
export function buildMenschenEntries(): MenschenEntry[] {
  const byId = new Map<string, MenschenEntry>();
  const cats = loadContactCategories();
  const contactIds = new Set(loadContacts().map((c) => c.deviceId));

  for (const chat of loadPersistedChats()) {
    // GRUPPEN gehören nicht hierher (Aras 1039e): „unter Menschen sind nur
    // Direkte Kontakte bzw. Chat/Anrufe" — jede Gruppe lebt ausschließlich im
    // Kreis, samt ihrem Chat. Vorher fielen nur System-Gruppen raus; eine
    // normale Gruppe lief in BEIDEN Listen mit, und wer im Kreis schrieb, sah
    // es auch unter Menschen. Der Weg ins Gruppen-Profil bleibt: Kreis →
    // Gruppen-Karte → Chat öffnen → Kopf antippen (`4 People Module.md` 4.15).
    if (chat.isGroup) continue;
    byId.set(chat.id, chatToEntry(chat));
  }

  for (const call of loadCallLog()) {
    let entry = byId.get(call.contactId);
    if (!entry) {
      entry = {
        id: call.contactId,
        kind: "person",
        avatar: call.contactAvatar ?? "",
        name: call.contactName,
        unreadCount: 0,
        missedCallCount: 0,
        lastCallAt: 0,
      };
      byId.set(call.contactId, entry);
    } else if (!entry.avatar && call.contactAvatar) {
      entry.avatar = call.contactAvatar;
    }
    applyCallToEntry(entry, call, getCallsSeenAt(call.contactId));
  }

  for (const c of loadContacts()) {
    if (!byId.has(c.deviceId)) {
      byId.set(c.deviceId, {
        id: c.deviceId,
        kind: "person",
        avatar: "",
        name: c.displayName,
        unreadCount: 0,
        missedCallCount: 0,
        lastCallAt: 0,
      });
    }
  }

  // 63a: Vom-Kontakt-geteilte Profildaten überlagern den eingefrorenen
  // Schnappschuss — frischer Name/Bild aus dem getrennten Speicher.
  const shared = loadSharedContactProfiles();
  for (const entry of byId.values()) {
    if (entry.kind !== "person") continue;
    const sp = shared[entry.id];
    if (!sp) continue;
    // 711 (Forgejo #59): Ein geteilter Name, der selbst die rohe Geräte-ID ist
    // (Kontakt ohne echten Namen — `identity.displayName` fällt auf die deviceId
    // zurück), darf den Eintrag nicht mit der ID überschreiben. Echter displayName
    // gewinnt, sonst der vom Kontakt gesetzte Spitzname; beides nur wenn es keine
    // nackte Geräte-ID ist. Fehlt beides, bleibt der bisherige Name stehen und das
    // 445-Sicherheitsnetz unten löst ihn auf (AL-ID › „Unbekannt").
    const sharedName =
      sp.displayName && !isDeviceId(sp.displayName) ? sp.displayName
      : sp.nickname && !isDeviceId(sp.nickname) ? sp.nickname
      : "";
    if (sharedName) entry.name = sharedName;
    if (sp.avatarBase64) entry.avatar = sp.avatarBase64;
  }

  // 417u: Verknüpfte Kinder mit ihrem Verwalter-Namen anzeigen. Die Menschen-Liste
  // las den Namen bisher nur aus dem Kontakt-Eintrag (`StoredContact.displayName`)
  // und den geteilten Profilen — beide werden NICHT aktualisiert, wenn der Verwalter
  // im Tab „Verknüpfte Kinder" einen Namen vergibt. Der dort gesetzte Name landet im
  // dauerhaften (geräte-synchronen) `linked_children`-Cache; genau den überlagern wir
  // hier, damit das Kind unter Menschen mit Namen statt der langen Geräte-ID erscheint.
  // childId === Kontakt-deviceId (siehe getChildPublicKey). Greift nur bei echtem
  // Namen — fällt der Cache-Name auf die childId (= Geräte-ID) zurück, lassen wir den
  // bestehenden (z.B. geteilten) Namen stehen.
  for (const child of loadLinkedChildren()) {
    const entry = byId.get(child.childId);
    if (!entry || entry.kind !== "person") continue;
    const name = child.displayName?.trim();
    if (!name || name === child.childId) continue; // nur die nackte Geräte-ID → nichts besser
    // Echter, vom Verwalter vergebener Name (nicht der AL-ID-Fallback): überall
    // anzeigen, auch über einen geteilten Namen. Liegt nur die AL-ID vor, ersetzt
    // sie ausschließlich die nackte Geräte-ID — ein geteilter Name bleibt stehen.
    const isRealName = name !== (child.alId ?? "").trim();
    if (isRealName || entry.name === entry.id) entry.name = name;
  }

  // 732 (Forgejo #70): Mein eigener, lokal vergebener Spitzname schlägt ALLE
  // bisherigen Überlagerungen — den vom Kontakt geteilten Namen genauso wie den
  // Verwalter-Namen eines verknüpften Kindes (Aras: „mein Eintrag soll angezeigt
  // werden, nicht was der Kontakt bei sich hat"). Steht bewusst VOR dem
  // Gelöschtes-Konto-Block: ist das Konto weg, bleibt „Gelöschtes Konto" stehen,
  // da hilft auch der schönste Spitzname nichts mehr.
  for (const entry of byId.values()) {
    if (entry.kind !== "person") continue;
    const nick = localContactNickname(entry.id);
    if (nick) entry.name = nick;
  }

  // 74: Kontakte mit gelöschtem Konto als „Gelöschtes Konto" ohne Bild zeigen —
  // überschreibt jeden noch vorhandenen Namens-/Bild-Schnappschuss. Die Person
  // ist dauerhaft weg; der Chatverlauf bleibt davon unberührt.
  const deletedAccounts = new Set(loadDeletedAccountContacts());
  if (deletedAccounts.size) {
    for (const entry of byId.values()) {
      if (entry.kind === "person" && deletedAccounts.has(entry.id)) {
        entry.name = i18n.t("menschen.deletedAccount");
        entry.avatar = "";
        entry.deletedAccount = true;
      }
    }
  }

  // 343a: Eingehende Kontakt-Anfragen als chat-artige Einträge „Kontakt-Anfrage"
  // einblenden. Existiert schon ein Eintrag für die ID (z.B. ein „Unbekannt"-
  // Sender, der vorher geschrieben hat), wird er nur markiert; sonst neu angelegt.
  for (const req of loadContactRequests()) {
    // 3301 (H4d): a request to a profile stands under the profile's entry id —
    // beside that profile's conversation, never on the page's row.
    const entryId = contactRequestEntryId(req);
    let entry = byId.get(entryId);
    if (!entry) {
      entry = {
        id: entryId,
        kind: "person",
        avatar: "",
        // 363z: nie die nackte ID als Namen zeigen — namenlose Absender
        // tragen die ID als displayName; dann lokale Auflösung nutzen.
        name: resolveContactRequestName(req),
        unreadCount: 0,
        missedCallCount: 0,
        lastCallAt: 0,
        lastActivity: {
          type: "message",
          timestamp: req.receivedAt,
          preview: i18n.t("menschen.contactRequestPreview"),
        },
      };
      byId.set(entryId, entry);
    }
    entry.contactRequest = true;
  }

  // 343b: Eingehende Kontakt-Empfehlungen („Teilen") als chat-artige Einträge
  // „Empfehlung" einblenden. Wie bei Anfragen: vorhandener Eintrag wird nur
  // markiert, sonst neu angelegt. Eine offene Anfrage (343a) hat Vorrang — wenn
  // beides für dieselbe Person vorliegt, bleibt die Anfrage-Markierung führend
  // (im Render hat isRequest Priorität vor isShare).
  for (const share of loadContactShares()) {
    let entry = byId.get(share.recommendedDeviceId);
    if (!entry) {
      entry = {
        id: share.recommendedDeviceId,
        kind: "person",
        avatar: "",
        name: share.recommendedDisplayName,
        unreadCount: 0,
        missedCallCount: 0,
        lastCallAt: 0,
        lastActivity: {
          type: "message",
          timestamp: share.receivedAt,
          preview: i18n.t("menschen.contactSharePreview", { name: share.fromDisplayName }),
        },
      };
      byId.set(share.recommendedDeviceId, entry);
    }
    entry.contactShare = true;
  }

  // 864: Eingehende Freigaben („X möchte etwas mit dir teilen") als chat-artige
  // Einträge einblenden, gruppiert nach Absender. Wie bei Empfehlungen: ein
  // vorhandener Eintrag wird nur markiert, sonst neu angelegt. Anfrage/Empfehlung
  // haben Vorrang (im Render: isRequest → isShare → isPendingShare).
  const pendingBySender = new Map<string, { name: string; latest: number }>();
  for (const s of loadPendingShares()) {
    const cur = pendingBySender.get(s.fromDeviceId);
    if (!cur) pendingBySender.set(s.fromDeviceId, { name: s.fromName, latest: s.receivedAt });
    else if (s.receivedAt > cur.latest) cur.latest = s.receivedAt;
  }
  for (const [fromDeviceId, info] of pendingBySender) {
    let entry = byId.get(fromDeviceId);
    if (!entry) {
      entry = {
        id: fromDeviceId,
        kind: "person",
        avatar: "",
        name: info.name,
        unreadCount: 0,
        missedCallCount: 0,
        lastCallAt: 0,
        lastActivity: {
          type: "message",
          timestamp: info.latest,
          preview: i18n.t("menschen.pendingSharePreview"),
        },
      };
      byId.set(fromDeviceId, entry);
    }
    entry.pendingShare = true;
  }

  // Kategorien für Person-Einträge ergänzen (nur Kontakte haben Kategorien).
  for (const entry of byId.values()) {
    if (entry.kind === "person") {
      entry.categories = cats[entry.id] ?? (contactIds.has(entry.id) ? ["friends"] : []);
    }
  }

  // Floating-Räume aus Pro-Raum-Setting (siehe Aufgabe 1021h) hinzufügen.
  for (const room of loadFloatingRoomEntries()) {
    byId.set(room.id, room);
  }

  // 445 (Forgejo #25): Letztes Sicherheitsnetz gegen die nackte Geräte-ID als
  // Listen-Name. Trägt ein Person-Eintrag nach allen Überlagerungen noch seine
  // rohe Geräte-ID als Namen (Kontakt ohne gepflegten Namen, kein geteiltes
  // Profil, kein Verwalter-Name), löst ihn derselbe Resolver wie Chat-Kopf und
  // Anruf-Banner auf: AL-ID als lesbare Notlösung, sonst „Unbekannt" — NIE die
  // rohe ID. Greift am Lese-Pfad ohne Migration/Reset: ein bei Bestands-Nutzern
  // gespeicherter Geräte-ID-Name verschwindet so beim nächsten Listen-Aufbau.
  // Forgejo #24: Auch greifen, wenn der Name eine ANDERE Geräte-ID ist als die
  // Eintrags-ID — alte Anruf-Log-Relikte (vor der Umstellung) tragen im Namens-
  // feld eine rohe Geräte-Kennung, die nicht der contactId entspricht; ohne den
  // isDeviceId-Zweig blieb sie als Listen-Name stehen.
  for (const entry of byId.values()) {
    if (entry.kind !== "person") continue;
    // 711 (Forgejo #59): auch ein LEERER Name (Kontakt-Code/Profil ohne echten
    // Namen) muss aufgelöst werden — sonst bliebe die Zeile namenlos. Nur ein
    // schon lesbarer Name (weder leer, noch die eigene ID, noch eine Geräte-ID)
    // bleibt unangetastet.
    if (entry.name && entry.name !== entry.id && !isDeviceId(entry.name)) continue;
    entry.name = resolveSenderDisplayName(entry.id);
  }

  // 293: Blockierte Einträge dauerhaft aus der Liste filtern. Der Block-Speicher
  // (aregoland_blocked) wird im P2P-Receiver schon für eingehende Pakete genutzt
  // — ohne diesen Filter taucht der blockierte Kontakt beim Neuaufbau aber wieder
  // auf (Belästigungs-Schutz, besonders für Kind-Konten relevant).
  const blocked = new Set(loadBlocked());
  if (blocked.size) {
    for (const id of blocked) byId.delete(id);
  }

  // 539a: Das EIGENE Konto darf nie als Kontakt/Chat in der eigenen Menschen-Liste
  // stehen (Aras-Bug: „ich sehe mich selbst als Kontakt"). Ein vor dem Empfangs-/
  // Speicher-Fix als „Kontakt" gelandetes eigenes Zweitgerät (gleicher EUDI-Hash,
  // andere deviceId) wird hier am Lese-Pfad ausgeblendet — ohne Migration/Reset,
  // wie die 445-/293-Netze oben.
  const ownIds = new Set(getAccountRoster().map((d) => d.deviceId));
  const meId = loadIdentity()?.deviceId;
  if (meId) ownIds.add(meId);
  for (const id of ownIds) byId.delete(id);

  // 3301 (H5b): a hidden identity's conversations, calls and requests stay out
  // of the Post until it is shown again with the unlock secret (CEO 3301t) —
  // all of them stand under `<peer>@<identity>`.
  for (const id of [...byId.keys()]) if (isHiddenConversation({ id })) byId.delete(id);

  // 539a: Eine vor dem Empfangs-Fix als roher Chat-Text durchgeschlagene interne
  // Steuer-Nachricht (z.B. `{"_t":"device_roster",…}`) nie als Vorschau zeigen.
  // Nur die Vorschau wird geleert — ein echter Kontakt bleibt in der Liste.
  for (const entry of byId.values()) {
    if (entry.lastActivity?.type === "message" && looksLikeInternalControlText(entry.lastActivity.preview)) {
      entry.lastActivity = { ...entry.lastActivity, preview: undefined };
    }
  }

  // 538o: Mehrere Geräte EINER Person zu EINEM Eintrag zusammenfassen. Bisher hing
  // jeder Eintrag an genau einer Geräte-ID — eine Person mit Handy + PC erschien
  // doppelt (Aras' Bug „ich sehe dich/mich doppelt"). Die Geräte werden über die
  // P2P geteilten Geräte-Listen zu einer Person gruppiert (person-identity).
  return collapsePersons(Array.from(byId.values()));
}

/**
 * 538o: Führt alle Person-Einträge, deren Geräte-IDs laut {@link person-identity}
 * zur selben Person gehören, zu EINEM Eintrag zusammen. Gruppen, Räume und Einzel-
 * Personen (genau ein Gerät bekannt) bleiben unverändert — keine Regression für den
 * Ein-Geräte-Pfad. Der zusammengeführte Eintrag erbt die ID des Vertreter-Geräts
 * (Hauptgerät, sonst kleinste ID) — diese ID stammt aus einem echten vorhandenen
 * Eintrag der Gruppe, bleibt also navigierbar (öffnet einen vorhandenen Chat).
 *
 * 1650 — HIER STAND DER VOLLE INDEX, MIT DEM SATZ „reine Anzeige — eine falsche
 * Faltung ist ärgerlich, nicht gefährlich". Der Satz stimmte wörtlich und war
 * trotzdem falsch: eine fremde behauptete Kennung erreicht die Ausgabe wirklich
 * nicht (der Vertreter kommt immer aus einem echten Eintrag) — aber die Faltung
 * entscheidet, WELCHER von zwei echten Kontakten die Zeile ist, und an der
 * Zeilen-Kennung hängt die HANDLUNG: `handleMenschenOpenChat` nimmt `entry.id`,
 * `handleMenschenStartCall` läuft durch denselben Handler (`App.tsx`). Die
 * Ausgabe dieser Funktion IST das Handlungs-Ziel; darum fallen Anzeige und
 * Zustellung hier zusammen, anders als bei der Kreis-Karte (1500/1648g).
 *
 * GEMESSEN (Tester, 1650, Verfassung V1'): Mallory schreibt Beas stilles
 * Zweitgerät in seine EIGENE Liste. Danach wird aus zwei Zeilen eine — Beas Zeile
 * ist weg, ohne dass etwas sagt warum (**P14**) —, und die verbleibende trägt
 * Beas Ungelesen-Zähler und Beas Vorschau bei MALLORYS Kennung. Wer sie antippt,
 * um Beas Nachricht zu lesen, landet bei Mallory und schreibt dorthin. Steuerbar,
 * nicht Zufall: der Vertreter geht nach `isMain`, dann nach der kleineren
 * Kennung — ein Schlüssel-Fingerabdruck, den ein Angreifer würfeln kann, bis er
 * kleiner ist (2 von 2 Läufen). Mallorys eigener NAME blieb dabei stehen; der
 * Köder ist der Zähler und die Vorschau, nicht ein falscher Name.
 *
 * Gefaltet wird darum nur noch auf BELEGTER Zugehörigkeit. Kein Rückfall auf die
 * Behauptung, wenn der Beweis leer ausgeht (**S12**) — auch nicht im
 * Startfenster, bevor `verifyStoredAttestations()` gelaufen ist; dort ist die
 * ungefaltete Liste die richtige Antwort (**P16**), und der Nachzug hängt an
 * `aregoland-contacts-changed` (`App.tsx`).
 *
 * WAS DAS KOSTET (**P14**): ein EHRLICHES Zweitgerät ohne beglaubigte Liste
 * faltet nicht mehr — dieselbe Person erscheint dann als ZWEI Zeilen. Beide sind
 * echt, beide navigierbar, beide tragen ihre eigene Aktivität; es verschwindet
 * nichts und es wird nichts umgeleitet. Mit fällt der Konto-Schlüssel-Hebel (693)
 * weg, den nur der volle Index kennt: er glättete eine selbst-heilende
 * Rest-Kante (zwei Geräte derselben Person beide als direkter Kontakt, geteilte
 * Liste per LWW veraltet), die jetzt bis zum nächsten beglaubigten
 * Listen-Empfang sichtbar bleibt. Zwei ehrliche Zeilen sind der hinnehmbare
 * Preis; eine still verschwundene wäre es nicht. Der Familien-Fall bleibt
 * unberührt — er faltet über den server-autoritativen Verbund (726), und der
 * steht im Beweis-Modus.
 */
function collapsePersons(entries: MenschenEntry[]): MenschenEntry[] {
  const index = buildPersonIndex({ provenOnly: true });
  const buckets = new Map<string, MenschenEntry[]>();
  const passthrough: MenschenEntry[] = [];
  for (const e of entries) {
    if (e.kind !== "person") { passthrough.push(e); continue; }
    const pid = index.personIdOf(e.id);
    const list = buckets.get(pid);
    if (list) list.push(e); else buckets.set(pid, [e]);
  }
  const merged: MenschenEntry[] = [];
  for (const list of buckets.values()) {
    merged.push(list.length === 1 ? list[0] : mergePersonBucket(list, index));
  }
  return [...passthrough, ...merged];
}

/** Faltet die Einträge aller Geräte einer Person zu einem Eintrag (538o). */
function mergePersonBucket(list: MenschenEntry[], index: PersonIndex): MenschenEntry {
  // Vertreter deterministisch: Hauptgerät zuerst, sonst kleinste ID.
  const rep = [...list].sort((a, b) => {
    const am = index.isMain(a.id) ? 0 : 1;
    const bm = index.isMain(b.id) ? 0 : 1;
    if (am !== bm) return am - bm;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];

  const acc: MenschenEntry = { ...rep, unreadCount: 0, missedCallCount: 0, lastCallAt: 0, lastActivity: undefined };
  const cats = new Set<string>(rep.categories ?? []);
  let req = false, share = false, pending = false;
  for (const e of list) {
    acc.unreadCount += e.unreadCount;
    acc.missedCallCount += e.missedCallCount;
    if (e.lastCallAt > acc.lastCallAt) acc.lastCallAt = e.lastCallAt;
    if ((e.lastActivity?.timestamp ?? 0) > (acc.lastActivity?.timestamp ?? 0)) acc.lastActivity = e.lastActivity;
    for (const c of e.categories ?? []) cats.add(c);
    req = req || e.contactRequest === true;
    share = share || e.contactShare === true;
    pending = pending || e.pendingShare === true;
    // Name/Bild-Lücken des Vertreters aus den übrigen Geräten füllen.
    if ((!acc.name || acc.name === acc.id) && e.name && e.name !== e.id) acc.name = e.name;
    if (!acc.avatar && e.avatar) acc.avatar = e.avatar;
  }
  acc.categories = cats.size ? Array.from(cats) : [];
  if (req) acc.contactRequest = true; else delete acc.contactRequest;
  if (share) acc.contactShare = true; else delete acc.contactShare;
  if (pending) acc.pendingShare = true; else delete acc.pendingShare;
  return acc;
}

/**
 * Smart-Sortierung: verpasste Anrufe + ungelesene Nachrichten oben, dann Recency.
 * 2943 (K LOW 9): one rule, not two copies — this is the tab mode `activity`.
 */
export function sortMenschenEntries(entries: MenschenEntry[]): MenschenEntry[] {
  return sortByMode(entries, "activity");
}

/** Lädt alle Einträge und sortiert sie smart. Wendet FSK-Hardlock-Filter für Kinder-Konten an. */
export function loadMenschenEntries(): MenschenEntry[] {
  return sortMenschenEntries(filterEntriesForChildLock(buildMenschenEntries()));
}
