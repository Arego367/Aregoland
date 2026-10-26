/**
 * FSK-Hardlock auf App-Ebene für Kinder-Konten (siehe Aufgabe 1021k).
 *
 * Regeln (437i — Aras-Entscheidung „ab FSK 12 nicht mehr abgeschlossen"):
 * - FSK 0 oder 6 + is_child=true → Hard-Lock: nur guardians-genehmigte Kontakte
 *   sichtbar, kein Anfragen-Bereich, kein Add-Contact-Pfad. Der Verwalter fügt
 *   Kontakte ein („Beim Kind einfügen"); das Kind bekommt davon nur Bescheid.
 * - FSK 12 (12–15 Jahre): KEIN Hard-Lock mehr. Das Kind entscheidet eigene
 *   Kontakte selbst (wie Erwachsene), kann hinzufügen und sieht seine volle
 *   Liste. Der Verwalter erfährt davon nichts (3023: ab 12 kein Hinweis an
 *   ihn; bis dahin stand hier ein Entscheidungs-Protokoll). Einzige verbleibende
 *   Schranke: das Kind kann sich nicht öffentlich auffindbar machen (Discover-
 *   ability-Toggle bleibt unter FSK 16 gesperrt, siehe MenschenSettingsTab 344a).
 * - FSK 16+ und Erwachsene: kein Hard-Lock, voll selbstbestimmt.
 *
 * Davon getrennt: {@link isChildStrangerScreened} — UNSOLICITED Fremd-Nachrichten/
 * -Anrufe (von Nicht-Kontakten) gehen für Kind-Konten unter FSK 12 an die
 * Verwalter (302-Bridge). 2943 (Aras 2943ai): ab 12 wie Kontaktanfragen direkt
 * ans Kind — der Verwalter erfährt nicht mehr, wer es anschreibt oder anruft.
 *
 * Verwalter-Genehmigung:
 * Ein Kontakt gilt als "guardians-genehmigt", sobald seine Aregoland-ID in
 * `aregoland_guardian_approved` steht. Dorthin landet er automatisch durch:
 * - family_contacts-Sync beim auth_ok (Verwalter+Geschwister)
 * - Verwalter-Inbox: Annehmen einer fremden Anfrage (siehe parent-inbox.ts)
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
// 3642bf: the age level's rules run in the core (card 0, `fsk.rs`) — the
// level as stored, the last server answer, the unverified wall.
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

function fskAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { fsk: question });
}
/**
 * The stored child flag is read by the core's account card (card 2, part
 * `identity`, start module — 3906a). Imported here directly, not through
 * `identity.ts`: that module imports this one.
 */
function identityAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { identity: question });
}
export const APPROVED_KEY = localKey("aregoland_guardian_approved", {
  travels: "guardian",
  how: "Vom Verwalter freigegebene Kontakte kommen über die Verwalter-Zustellung und family_contacts auf jedes Kind-Gerät.",
});
/** Verwalter-Freigabe der Haus-„Gefällt-mir"/Upvote-Zähler fürs Kind (552h). */
export const CHILD_ROOM_LIKES_KEY = localKey("aregoland_child_room_likes", {
  travels: "guardian",
  how: "Verwalter-Vorgabe „Likes im Haus“, zugestellt an jedes Kind-Gerät.",
});
/**
 * 556: Guardian switch "upvote questions in a house call" for a child under 12.
 * "false" = the guardian turned it off (no vote button, no counts). Default ON —
 * unlike {@link CHILD_ROOM_LIKES_KEY}, which is closed until released. Written
 * only by `applyGuardianSetting('call_votes')`; read by
 * {@link areChildCallVotesBlocked}.
 */
export const CHILD_CALL_VOTES_KEY = localKey("aregoland_child_call_votes", {
  travels: "guardian",
  how: "Verwalter-Vorgabe „Fragen im Anruf hochstimmen“, zugestellt an jedes Kind-Gerät.",
});
/** Verwalter-Welt-Hebel fürs FSK-0/6-Kind (694): "on" | "limited" | "off". */
export const CHILD_WORLD_MODE_KEY = localKey("aregoland_child_world_mode", {
  travels: "guardian",
  how: "Verwalter-Vorgabe für den Welt-Modus, zugestellt an jedes Kind-Gerät.",
});
/**
 * Verwalter-Schalter „Häuser finden" fürs FSK-0/6-Kind (1129b). "false" = der
 * Verwalter hat die Haus-Suche abgeschaltet. Default AN — anders als
 * {@link CHILD_ALLOW_LINKS_KEY}, das ab Werk zu ist. Geschrieben ausschließlich
 * von `applyGuardianSetting('space_search')`; gelesen von
 * {@link isChildSpaceSearchOff}.
 */
export const CHILD_SPACE_SEARCH_KEY = localKey("aregoland_child_space_search", {
  travels: "guardian",
  how: "Verwalter-Vorgabe „Haus-Suche erlaubt“, zugestellt an jedes Kind-Gerät.",
});
/**
 * 3404i (Aras 3404f/3404r): Verwalter-Schalter „Nachrichten von Unbekannten"
 * fürs Kind unter 12. "false" = Fremde dürfen dem Kind nicht schreiben, es nicht
 * anrufen und nicht anfragen — auf dem Kind-Gerät quittiert und sofort
 * verworfen, nichts geht an den Verwalter, nichts wird gespeichert. Default AN
 * (= die Weiterleitung an den Verwalter, 4.9). Geschrieben ausschließlich von
 * `applyGuardianSetting('strangers')`; gelesen von {@link isChildStrangersOff}.
 */
export const CHILD_STRANGERS_KEY = localKey("aregoland_child_strangers", {
  travels: "guardian",
  how: "Verwalter-Vorgabe „Nachrichten von Unbekannten“, zugestellt an jedes Kind-Gerät.",
});
/**
 * Verwalter-Freigabe „Links erlauben" fürs FSK-0/6-Kind (838). "true" = der
 * Verwalter erlaubt dem Kind das Öffnen von Links; sonst werden Links als reiner
 * Text gezeigt. Geschrieben ausschließlich von `applyGuardianSetting('allow_links')`;
 * gelesen von `areLinksAllowed()` in {@link ../lib/allow-links.ts}. Default AUS.
 */
export const CHILD_ALLOW_LINKS_KEY = localKey("aregoland_child_allow_links", {
  travels: "guardian",
  how: "Verwalter-Wert „Links erlauben“, zugestellt an jedes Kind-Gerät.",
});
/**
 * Sammel-Schlüssel der vom Verwalter zugestellten Kind-Einstellungen.
 * ACHTUNG: geteiltes Objekt — `calendar-proposals.ts` legt hier `visibleSpaceIds`
 * ab, hier kommt `calls_enabled` dazu. Beide Seiten MÜSSEN lesen-ändern-schreiben
 * (siehe {@link saveChildCallsEnabled}); ein `setItem` mit dem ganzen Objekt
 * löschte die Felder der jeweils anderen Seite.
 */
export const CHILD_SETTINGS_KEY = localKey("aregoland_child_settings", {
  travels: "guardian",
  how: "Kind-Einstellungen stellt der Verwalter-Kanal jedem Gerät des Kindes zu.",
});

// ── 2943 D8: the last SERVER-CONFIRMED account state ─────────────────────────
//
// The gates below read localStorage, which the person on the device can edit:
// a child writing level 18 or `is_child:false` opened world, likes, links,
// calls and silenced the guardian reports until the next boot. Now every gate
// also asks what the owner-proven `/whoami` said last (`child-account-sync.ts`
// writes it after login, on foreground and whenever the local state turns
// looser than it), and the STRICTER of the two wins. In memory only — a value
// in storage would be just as editable. Unknown (`null`, before the first
// answer of this run) changes nothing; the boot `/whoami` covers that window.
// It only ever tightens: a server that wrongly says „child" locks, it does not
// make anybody a guardian (the guardian list stays anchored, 834).

interface ServerAccountState {
  level: number | null;
  isChild: boolean | null;
}

// The state itself lives in the core's FSK part (runtime only, as before).

/** Record what the owner-proven `/whoami` just said. Only known fields change. */
export function noteServerAccountState(next: { level?: number; isChild?: boolean }): void {
  actCard(CoreCard.App, { fsk: { op: "serverAccount", level: next.level, isChild: next.isChild } });
}

/** The last server-confirmed state of this run (`null` fields: not known yet). */
export function serverAccountState(): Readonly<ServerAccountState> {
  return fskAsk<ServerAccountState>({ q: "serverAccount" });
}

/** Test hook: forget the server-confirmed state. */
export function resetServerAccountState(): void {
  actCard(CoreCard.App, { fsk: { op: "resetServerAccount" } });
}

/** The child flag as stored on this device — no server state mixed in. */
export function localIsChildAccount(): boolean {
  // 2942: a child status the store refused keeps the lock (fail closed).
  if (childStatusUnsaved) return true;
  return identityAsk<boolean>({ q: "childFlag" });
}

/**
 * The guardian's call limit of a child account (`aregoland_child_settings`);
 * no limit for any other account. Read at call time by the house call.
 */
export function childMaxCallParticipants(): number {
  try {
    if (!identityAsk<boolean>({ q: "childFlag", loose: true })) return Infinity;
    const settings = JSON.parse(localStorage.getItem("aregoland_child_settings") ?? "{}");
    return settings.max_call_participants ?? Infinity;
  } catch { return Infinity; }
}

/**
 * 2942: set by `setKindStatus` (identity.ts) when the store refused the child
 * status. For the rest of the session every `isChildAccount` answers `true` —
 * the child lock fails closed instead of staying open on a full store (P16).
 */
let childStatusUnsaved = false;

export function isChildStatusUnsaved(): boolean {
  return childStatusUnsaved;
}

export function setChildStatusUnsaved(value: boolean): void {
  childStatusUnsaved = value;
}

/** The level as stored on this device (`null` when none is stored). */
export function localFskLevel(): number | null {
  return fskAsk<number | null>({ q: "localLevel" });
}

/**
 * True wenn das aktuelle Konto ein Kind-Konto ist (is_child=true oder accountType=child).
 * 2943: the ONE definition — every caller imports it from here. Read by the
 * core through the store door, so an identity still on the shelf (storage
 * full) counts too.
 * 2943 D8: a child account by the last server answer stays one, whatever the
 * storage says now.
 */
export function isChildAccount(): boolean {
  return localIsChildAccount() || serverAccountState().isChild === true;
}

/**
 * Aktuelles FSK-Level (Default 0 wenn nicht gesetzt).
 * 2943 D8: never above the last server-confirmed level.
 */
export function loadFskLevel(): number {
  return fskAsk<number>({ q: "level" });
}

/**
 * 987 (Aras-Grundsatz aus 921): Ab dieser Altersfreigabe ist das Konto
 * eigenständig — der Verwalter kann an KEINER Einstellung mehr etwas tun.
 */
export const SELF_DETERMINATION_FSK = 12;

/**
 * DIE eine Regel für „ab 12 bestimmt das Kind selbst" (987).
 *
 * Ab Altersfreigabe 12 hat das Kind sein (später EUDI-verbürgtes) eigenes Alter;
 * ab da wirkt keine Verwalter-Vorgabe mehr — weder eine frisch zugestellte noch
 * eine, die aus der Zeit davor noch gespeichert ist. Das ist Aras' Grundsatz
 * „kindersicher von Grund auf, nicht weil ein Verwalter es sicher einstellt":
 * die Voreinstellungen des eigenständigen Kontos gelten, nicht der alte
 * Verwalter-Wert.
 *
 * Hängt bewusst an der FSK-STUFE, nicht an {@link isChildAccount} — ein Konto,
 * das sich auf 12+ ausgewiesen hat, ist eigenständig, egal ob noch eine
 * Verwalter-Verknüpfung besteht (die bleibt bis 18 bestehen und darf weiterhin
 * gelöst werden, beidseitig — siehe Deckblatt 987 Schritt H).
 *
 * Zwei Riegel, beide nötig (fail-closed, Muster 2.5.1): der Server weist den
 * Verwalter-Auftrag ab (`child_self_verified`), und die Lese-/Übernahme-Seite
 * hier ignoriert ihn, falls er doch ankommt (der offene Inbox-Relay
 * authentifiziert den Absender nicht).
 */
export function isChildSelfDetermined(): boolean {
  return fskAsk<boolean>({ q: "selfDetermined" });
}

/**
 * True, wenn die FSK-Stufe EUDI-verbürgt ist (echte Alters-Bestätigung über die
 * EUDI-Karte), nicht nur selbst angegeben oder vom Verwalter gesetzt. Die
 * Alters-Erreichbarkeit (Fremd-Erreichbarkeit, alters-gematchte Auffindbarkeit
 * im geteilten Ort, offene Verzeichnis-Suche) stützt sich AUSSCHLIESSLICH
 * hierauf (Aras 550l/550q) — nie auf selbst angegebenes Alter, sonst gäbe ein
 * als „FSK 12" getarnter Erwachsener ein Einfallstor. FSK 12/16/18 sind ohnehin
 * EUDI-pflichtig (siehe auth/fsk.ts), FSK 0/6 setzt der Verwalter (method
 * "parent") — die zählen hier bewusst NICHT als EUDI-verbürgt.
 */
export function isEudiVerifiedAge(): boolean {
  return fskAsk<boolean>({ q: "eudiAge" });
}

/**
 * Globaler Live-Gang-Hebel für die Selbst-Freischaltung (Aras 550k/550q/553a).
 *
 * Der EINE globale Schalter, der entscheidet, ob die beiden 16+-Schalter
 * („Anfragen erlauben" / „In der Suche auffindbar") überhaupt nutzbar sind.
 *
 * - `true`  = Testphase: die Schalter sind ab EUDI-verbürgtem FSK 16 verfügbar
 *   und einschaltbar — Auffindbarkeit/Anfragen lassen sich JETZT real testen.
 * - `false` = offizieller Live-Gang: die Schalter sind app-weit wieder gesperrt,
 *   JEDER ist contacts-only und nicht offen auffindbar (egal was lokal steht).
 *
 * 553a: Default ist in der Testphase bewusst `true` (statt der früheren harten
 * Launch-Sperre). Zum echten Start wird hier auf `false` umgelegt — der Hebel
 * bleibt erhalten, nur sein Default kippt. Die Schalter sind vollständig gebaut
 * (EUDI-fertig) und greifen so oder so, ohne dass am Verbindungs-/Anruf-Code
 * nochmal etwas geändert werden muss. Aras' Wunsch: „kein Bock, das mit
 * ‚anrufen funktioniert nicht‘ nochmal anzufassen".
 */
export const SELF_UNLOCK_TESTPHASE_ENABLED = true;

/**
 * Darf dieses Konto die Fremd-Erreichbarkeit / offene Auffindbarkeit selbst
 * freischalten (die beiden 16+-Schalter)? Nur ab EUDI-verbürgtem FSK 16 und nur,
 * solange der globale Live-Gang-Hebel die Selbst-Freischaltung erlaubt
 * ({@link SELF_UNLOCK_TESTPHASE_ENABLED}). Unter FSK 16 niemals — die ganz
 * Kleinen bleiben zu, die 12–15-Jährigen finden sich nur im geteilten Ort.
 *
 * 2952jn: Der Schalter „Anfragen erlauben" hängt nicht mehr hieran (er ist ab
 * 12 bedienbar, `contact:accept-unknown`); dieser Riegel gilt weiter für den
 * Anruf eines Fremden (`strangerCallsAllowed`, native Hülle) und die
 * Auffindbarkeit in der Suche.
 */
export function canSelfUnlockReachability(): boolean {
  return SELF_UNLOCK_TESTPHASE_ENABLED && loadFskLevel() >= 16 && isEudiVerifiedAge();
}

/**
 * Harte Mauer für UNbestätigte Konten (Aufgabe 441i — Aras-Entscheidung).
 *
 * Ein frisch erstelltes Konto trägt `verified=false`, solange es nicht durch
 * eine der zwei Onboarding-Türen gegangen ist (EUDI-Verifikation → verified=true,
 * oder Verwalter-Anbindung → der Verwalter setzt die FSK-Stufe). Bis dahin ist es
 * „stumm": keine sozialen Aktionen (Kontakt einfügen, Suche, Anfragen, Haus-
 * Beitritt). Die Sperre hängt am `verified`-Anker, NICHT an `is_child` — ein
 * frisches Konto trägt das Kind-Flag nie, sickerte also bisher komplett durch
 * (Befund Audit 441b). Auch die Rück-Sperre (Verwalter löst Kind) landet hier:
 * das Konto fällt zurück auf verified=false und ist wieder stumm.
 *
 * Getrennt von {@link isChildLocked}: jenes regelt die Verwalter-Kontrolle eines
 * bereits bestätigten Kind-Kontos; dieses hier ist die Grund-Mauer davor.
 */
export function isAccountUnverified(): boolean {
  return fskAsk<boolean>({ q: "unverified" });
}

/**
 * True wenn das Konto FSK-hardgelockt ist (Kind-Konto auf FSK 0 oder 6).
 *
 * 437i: FSK 12 ist NICHT mehr gelockt — ein 12–15-jähriges Kind entscheidet
 * eigene Kontakte selbst, kann hinzufügen und sieht seine volle Liste. Steuert:
 * Listen-Filter ({@link filterEntriesForChildLock}), Add-Contact-/QR-Sperre,
 * „Neue Gruppe"-Sperre und das Weiterleiten eingehender Kontakt-Anfragen an die
 * Verwalter (FSK-Treppe). NICHT das Fremd-Screening — dafür
 * {@link isChildStrangerScreened}.
 */
export function isChildLocked(): boolean {
  if (!isChildAccount()) return false;
  const lvl = loadFskLevel();
  return lvl === 0 || lvl === 6;
}

/**
 * Harte Schranke für die Art der Kontakt-Aufnahme nach FSK-Stufe (Aufgabe 441k —
 * Aras-Entscheidung). True heißt: dieses Konto darf Kontakte NUR per QR-Scan in
 * Person aufnehmen (beide Geräte vor Ort) — Kurzcode-Einlösen und Verzeichnis-
 * Suche sind gesperrt. Gilt für FSK 6 und 12; ab FSK 16 sind Kurzcode, Suche und
 * QR frei.
 *
 * Sinn (Threat-Model-Außenschutz): ein Internet-Fremder müsste leibhaftig daneben
 * stehen, um an ein Kind zu kommen — ein vorgesagter Kurzcode oder ein Treffer in
 * der Suche reicht nicht. Hängt an der FSK-STUFE, NICHT an is_child: auch ein
 * selbstständiges FSK-6/12-Konto bekommt die Schranke. FSK 0 ist ohnehin durch die
 * harte Mauer ({@link isAccountUnverified}) stumm; der Schwellwert < 16 deckt es
 * mit ab. Gilt nur für die AKTIONS-Pfade (Scan/Einlösen/Suche); die Anzeige-Sperre
 * des eigenen Codes (< FSK 12) lebt unverändert in QRCodeScreen/AddContactScreen.
 */
export function isInPersonContactOnly(): boolean {
  return loadFskLevel() < 16;
}

/**
 * True wenn unaufgeforderte Fremd-Nachrichten/-Anrufe (von Nicht-Kontakten) für
 * dieses Kind-Konto an die Verwalter weitergereicht werden (302-Bridge), statt
 * direkt beim Kind aufzuschlagen. Gilt für Kind-Konten unter FSK 12.
 *
 * 2943 (Aras 2943ai): dieselbe Grenze wie Kontaktanfragen (`isContactFrameGuarded`
 * am Server, {@link SELF_DETERMINATION_FSK}). Ab 12 wird das Kind selbstständig:
 * ein Fremder, der schreibt oder anruft, landet beim Kind wie bei einem
 * Erwachsenen (mit „Unbekannt"-Markierung, 4.12), und der Verwalter erfährt
 * nicht, wer es war. Bis 2943 galt hier < 16 (437i).
 */
export function isChildStrangerScreened(): boolean {
  return isChildAccount() && loadFskLevel() < SELF_DETERMINATION_FSK;
}

/**
 * True wenn die Haus-„Gefällt-mir"/Upvote-Zähler für dieses Kind-Konto GESPERRT
 * sind (EU-Kommission-Leitlinie zu Art. 28 DSA, 6.3.1.9 — Aufgabe 552h).
 *
 * Engagement-Metriken (Like-/Upvote-Zähler) dürfen für Minderjährige nicht per
 * Default eingeschaltet sein. Für Kind-Konten sind sie daher gesperrt, bis der
 * Verwalter sie bewusst freischaltet — die Freigabe kommt E2E über den Verwalter-
 * Kanal (guardian-settings 'room_likes', FamilyTab) und landet in
 * {@link CHILD_ROOM_LIKES_KEY} ("true" = frei). Erwachsene sind NIE gesperrt.
 * Steuert das Verstecken des Like-Knopfs + -Zählers im Haus-News-Feed
 * (SpacesScreen) sowie den Guard im Upvote-Handler (P2P-Sync-Pfad).
 *
 * 987: Ab FSK 12 ({@link isChildSelfDetermined}) NIE mehr gesperrt. Diese
 * Kategorie ist ab Werk ZU, bis der Verwalter freigibt — nimmt man dem Verwalter
 * ab 12 den Hebel, ohne hier die Voreinstellung zu drehen, säße ein 12-Jähriger
 * dauerhaft fest (die Sperre bliebe stehen und niemand könnte sie mehr lösen).
 * Ab 12 gilt die Voreinstellung des eigenständigen Kontos: frei. Der gespeicherte
 * Verwalter-Wert bleibt unangetastet — fällt das Konto je wieder unter 12, greift
 * er erneut (gleiches Muster wie {@link loadChildWorldMode}).
 */
export function areChildRoomLikesBlocked(): boolean {
  if (!isChildAccount()) return false;
  if (isChildSelfDetermined()) return false;
  try {
    return localStorage.getItem(CHILD_ROOM_LIKES_KEY) !== "true";
  } catch {
    return true; // Unlesbarer Status = sicherheitshalber gesperrt
  }
}

/**
 * 556: True when this child may NOT upvote other people's questions in a house
 * call and sees no vote counts there. Asking questions is always allowed — this
 * gates only the vote button and the numbers (SpaceCallOverlay). The event
 * `aregoland-call-votes-changed` fires when the guardian value arrives.
 *
 * Default ON: only an explicit stored "false" blocks. Unreadable storage does
 * NOT block — a child whose guardian never touched the switch would otherwise
 * lose votes on a storage fault. That is the opposite of
 * {@link areChildRoomLikesBlocked} (default OFF, fails closed) and the same as
 * {@link areChildCallsBlocked}: the stored value, not the failure, decides.
 *
 * Adults are never blocked. From FSK 12 ({@link isChildSelfDetermined}) never
 * blocked either (987); the stored guardian value stays untouched and applies
 * again should the account fall back under 12.
 */
export function areChildCallVotesBlocked(): boolean {
  if (!isChildAccount()) return false;
  if (isChildSelfDetermined()) return false;
  try {
    return localStorage.getItem(CHILD_CALL_VOTES_KEY) === "false";
  } catch {
    return false; // default ON — a storage fault does not take the votes away
  }
}

export type ChildWorldMode = "on" | "limited" | "off";

/**
 * Verwalter-Welt-Hebel (694, Aras-Grundsatz). Der Verwalter darf bei FSK-0/6-
 * Kindern die WELT (öffentlicher Feed) zusätzlich begrenzen ("limited" = nur die
 * harmlosesten Inhalte, FSK 0) oder ganz abschalten ("off"). Default "on".
 *
 * Der Hebel VERSCHWINDET ab FSK 12: ein Kind, das sich selbst (später per EUDI)
 * auf 12+ ausgewiesen hat, bestimmt seine Welt selbst — kein Verwalter-Eingriff
 * mehr. Darum liefert diese Funktion ab FSK 12 immer "on", ohne den gespeicherten
 * Verwalter-Wert zu löschen (fällt das Kind je wieder unter 12, greift er erneut).
 * Für Nicht-Kind-Konten (Verwalter/Erwachsene) immer "on".
 */
export function loadChildWorldMode(): ChildWorldMode {
  if (!isChildAccount()) return "on";
  if (isChildSelfDetermined()) return "on"; // ab FSK 12 kein Verwalter-Eingriff (987)
  try {
    const raw = localStorage.getItem(CHILD_WORLD_MODE_KEY);
    return raw === "off" || raw === "limited" ? raw : "on";
  } catch {
    return "on";
  }
}

/** True, wenn der Verwalter die Welt fürs Kind ganz abgeschaltet hat (694). */
export function isChildWorldOff(): boolean {
  return loadChildWorldMode() === "off";
}

/**
 * 3404i: Hat der Verwalter „Nachrichten von Unbekannten" ausgeschaltet? Nur für
 * ein Kind unter 12 (wie jeder Verwalter-Hebel, ab 12 entscheidet das Kind über
 * seine eigene Einstellung „Nachrichten und Anrufe von Unbekannten", 4.12).
 * Default AN — nur ein ausdrückliches "false" schaltet ab; ein Speicher-Fehler
 * lässt die Weiterleitung an den Verwalter stehen, er sieht den Fremden dann.
 */
export function isChildStrangersOff(): boolean {
  if (!isChildAccount()) return false;
  if (isChildSelfDetermined()) return false;
  try {
    return localStorage.getItem(CHILD_STRANGERS_KEY) === "false";
  } catch {
    return false;
  }
}

/**
 * 1129b (Aras) — Der Verwalter kann seinem Kind die Haus-Suche abschalten:
 * „Für Verwalter das erlauben es zu finden oder nicht, also Schalter für sein
 * Kind, aber Inhalt bleibt wie überall gleich."
 *
 * Nur AN oder AUS. Es gibt bewusst keine kuratierte Kinder-Auswahl — WAS das
 * Kind findet, entscheidet allein der Stufenfilter am Server (1057c), und der
 * steht schon. Default AN: die Stufe filtert bereits, und beitreten kann das
 * Kind ohnehin nicht allein (1129a).
 *
 * **Das ist Anzeige, kein Schutzversprechen** (S7). Der Schutz sitzt im
 * Stufenfilter und in der Beitritts-Zustimmung — dieser Schalter räumt nur die
 * Suche vom Bildschirm. Er darf darum nirgends als Sicherheits-Zusage auftreten.
 *
 * Wie jeder Verwalter-Hebel verschwindet er ab FSK 12 ({@link isChildSelfDetermined}),
 * ohne den gespeicherten Wert zu löschen — gleiches Muster wie
 * {@link loadChildWorldMode}. Für Nicht-Kind-Konten nie an.
 */
export function isChildSpaceSearchOff(): boolean {
  if (!isChildAccount()) return false;
  if (isChildSelfDetermined()) return false;
  try {
    return localStorage.getItem(CHILD_SPACE_SEARCH_KEY) === "false";
  } catch {
    return false; // Default AN — ein Speicher-Fehler nimmt dem Kind die Suche nicht
  }
}

/**
 * Roher Verwalter-Wert des Anruf-Schalters. `undefined` = nie zugestellt.
 * Getrennt von {@link areChildCallsBlocked}, damit der Zustell-Pfad
 * (guardian-settings 'calls') den Vorher-Wert für seinen `changed`-Vergleich
 * unabhängig vom Konto-Typ lesen kann.
 */
export function loadChildCallsEnabled(): boolean | undefined {
  try {
    const settings = JSON.parse(localStorage.getItem(CHILD_SETTINGS_KEY) ?? "{}");
    return typeof settings?.calls_enabled === "boolean" ? settings.calls_enabled : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Verwalter-Hauptschalter „Anrufe" — aus heißt AUSNAHMSLOS aus: das Kind wird
 * nicht angeklingelt UND kann selbst nicht anrufen, 1:1 wie Haus-Runde, auch
 * nicht den Verwalter (der hat den Schalter ja selbst in der Hand).
 *
 * Nicht zu verwechseln mit `notifications.calls` (guardian-settings) — das ist
 * nur der Klingelton. Hier geht es um die Erlaubnis selbst.
 *
 * Wahrheitsquelle ist der Server (`user_auth.calls_enabled`), der den Schalter
 * dort durchsetzt, wo er ohnehin vermittelt: Weck-Ruf (`/push/call`, Anrufer wie
 * Angerufener) und Haus-Beitritt. Diese Geräte-Prüfung deckt den Rest ab — den
 * 1:1-Anruf, der direkt über den Daten-Kanal läuft, wo der Server gar nicht
 * gefragt wird und darum nichts blocken KANN.
 *
 * Default ist ERLAUBT (Server-Spalte steht auf 1): nur ein ausdrückliches
 * `false` sperrt. Ein unlesbarer Speicher sperrt daher bewusst NICHT — sonst
 * verlöre ein Kind, dessen Verwalter den Schalter nie angefasst hat, bei einem
 * Speicher-Fehler jeden Anruf (auch den zum Verwalter). Das ist der Unterschied
 * zu {@link areChildRoomLikesBlocked}, dessen Default AUS ist und das darum
 * umgekehrt fail-closed geht. Dass das Gerät hier fail-open ist, ist tragbar,
 * weil die harte Sperre server-seitig sitzt und ohne localStorage auskommt.
 *
 * 987: Ab FSK 12 ({@link isChildSelfDetermined}) NIE mehr gesperrt — „Anrufen
 * ganz abschalten" ist der Hebel, der am spürbarsten ins Leben eingreift, und ab
 * 12 gehört er dem Kind. Ein vom Verwalter vor der Hochstufung gesetztes `false`
 * darf nicht als Sperre stehen bleiben; der gespeicherte Wert wird nur ignoriert,
 * nicht gelöscht. Der Server macht dasselbe an seinen beiden Durchsetzungs-
 * Stellen (Weck-Ruf, Haus-Beitritt).
 */
export function areChildCallsBlocked(): boolean {
  if (!isChildAccount()) return false;
  if (isChildSelfDetermined()) return false;
  return loadChildCallsEnabled() === false;
}

/**
 * Anruf-Schalter aufs Kind-Gerät schreiben. Zwei Schreiber, beide gewollt:
 * der Boot-`/whoami` (App.tsx) holt den Grundstand aus der Server-Wahrheit —
 * auch nach Neuinstallation/Gerätewechsel, wo eine einmal quittierte Zustellung
 * nie wieder käme —, und die E2E-Zustellung (guardian-settings 'calls') hält ihn
 * live, damit die Sperre sofort greift statt erst beim nächsten Start.
 * Lesen-ändern-schreiben, siehe {@link CHILD_SETTINGS_KEY}.
 */
export function saveChildCallsEnabled(enabled: boolean): void {
  try {
    const raw = JSON.parse(localStorage.getItem(CHILD_SETTINGS_KEY) ?? "{}");
    const settings = raw && typeof raw === "object" ? raw : {};
    settings.calls_enabled = enabled;
    writeLocal(CHILD_SETTINGS_KEY, JSON.stringify(settings));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("aregoland-child-settings-changed"));
    }
  } catch { /* Speicher voll/gesperrt — Server-Gate bleibt die harte Sperre */ }
}

/** Liste der vom Verwalter genehmigten Kontakt-IDs. */
export function loadVerwalterApproved(): string[] {
  try {
    const raw = localStorage.getItem(APPROVED_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Markiert einen Kontakt als vom Verwalter genehmigt. Idempotent. */
export function markVerwalterApproved(deviceId: string): void {
  if (!deviceId) return;
  const list = loadVerwalterApproved();
  if (!list.includes(deviceId)) {
    list.push(deviceId);
    writeLocal(APPROVED_KEY, JSON.stringify(list));
  }
}

/** Entfernt einen Kontakt aus der Verwalter-Genehmigt-Liste. */
export function unmarkVerwalterApproved(deviceId: string): void {
  if (!deviceId) return;
  const list = loadVerwalterApproved().filter((id) => id !== deviceId);
  writeLocal(APPROVED_KEY, JSON.stringify(list));
}

/** True wenn der Kontakt vom Verwalter genehmigt ist. */
export function isContactVerwalterApproved(deviceId: string): boolean {
  return loadVerwalterApproved().includes(deviceId);
}

/**
 * Filtert Menschen-Liste-Einträge für Kind-Konto-Hard-Lock:
 * - Personen: nur wenn vom Verwalter genehmigt
 * - Gruppen: nur wenn der Gruppen-/Raum-Eintrag in der genehmigten Liste steht
 *   (Gruppen-Mitgliedschaft wird vom Server kontrolliert — wenn die Gruppe lokal
 *   bekannt ist, gilt sie als genehmigt; trotzdem hier defensiv über Approved-Liste).
 * - Räume: bleiben sichtbar (Raum-Mitgliedschaft = Verwalter-Entscheidung beim Beitritt).
 *
 * Bei nicht-gelockten Konten: Liste unverändert.
 */
export function filterEntriesForChildLock<T extends { id: string; kind: string }>(
  entries: T[],
): T[] {
  if (!isChildLocked()) return entries;
  const approved = new Set(loadVerwalterApproved());
  return entries.filter((e) => {
    if (e.kind === "room") return true;
    return approved.has(e.id);
  });
}
