/**
 * Aregoland — Kind→Verwalter-Bridge: lokale Warteschlange (Aufgabe 812)
 *
 * Gegenstück zu `guardian-delivery-outbox.ts` (Verwalter→Kind, 483h) für die
 * Gegenrichtung. Seit die Bridge verschlossen läuft (`guardian-relay-crypto.ts`),
 * braucht das Kind den Schlüssel jedes Verwalter-Geräts, um überhaupt senden zu
 * können — und der ist nicht immer sofort da (frisch verknüpft, oder ein
 * Zweitgerät des Verwalters, das das Kind noch nie getroffen hat). Vorher verfiel
 * die Meldung in dem Fall still.
 *
 * **Nur EIGENE Meldungen des Kindes (Weg B, 812h):** Entscheidung, Kalender-Abo und
 * -Wunsch, Cloud-Dienst. Das sind einmalige Ereignisse ohne natürlichen
 * Wiederversuch — ginge die Meldung verloren, erführe der Verwalter es nie. Die
 * Fremd-Anfrage (`stranger_request`) läuft NICHT durch diese Warteschlange: 302 hält
 * Fremd-Klartext vom Kind-Gerät fern, und ein hartnäckiger Fremder löst sie ohnehin
 * neu aus (sie geht direkt-oder-verfällt, siehe `parent-inbox.ts`).
 *
 * DIE MELDUNG WARTET LOKAL auf dem Kind-Gerät und geht raus, sobald Schlüssel
 * und Verbindung da sind. Kein Server-Puffer.
 *
 * HIER STAND „egal ob 48 Stunden oder 48 Jahre". Das war der Wortlaut von **S2**,
 * und der gilt seit 1831 nicht mehr: Warten hat eine Frist, und ein Nein kommt
 * sofort. Die Fristen stehen als Spalte `expiry` in `DELIVERY_RULES`
 * (`delivery-pipeline.ts`), je Sorte und mit Grund.
 *
 * **Diese Warteschlange trägt KEINE UHR, und seit 1874 ist das entschieden**
 * ({@link GUARDIAN_RELAY_EXPIRY}) — vorher war es bloß ungemessen. Sie wartet
 * weiter unbegrenzt, aber nicht mehr grundlos, und der Grund steht im selben
 * Typ wie jede Frist der Tabelle.
 *
 * **Was sie stattdessen bekommen hat, ist ein Ende am GEGENSTAND**
 * ({@link relayObjectGone}): Fällt weg, worum eine wartende Meldung bittet,
 * geht die Meldung mit. Das ist das Ende, das zu dieser Warteschlange passt —
 * ihre Einträge veralten nicht nach Tagen, sondern wenn ihre Sache erledigt
 * oder zurückgezogen ist.
 *
 * **Ereignisgesteuert, kein Nachbohren.** Es gibt bewusst KEINEN Wiederhol-Timer
 * (anders als der Backoff-Treiber in `App.tsx`, der die Verwalter→Kind-Outbox
 * treibt): Ein regelmäßiges Nachfassen wäre für den Server ein ablesbares Muster
 * — „bei dem Kind wartet etwas". Stattdessen hängt der Versand an Ereignissen, die
 * ohnehin passieren:
 *  - **`auth_ok` bei jedem (Re)Connect** — der verlässliche Auslöser. Das Kind ist
 *    ein dauerhaft „versteckter" Client (`hideOnline`), darum trägt der Server es
 *    NICHT in seine Watcher-Liste ein und schickt ihm keine laufenden
 *    `presence_update`-Pushes (`server.js`, `if (!hideOnline)`). Es erfährt den
 *    Anwesenheits-Stand seiner Verwalter also beim Verbindungsaufbau (die `keys`/
 *    `statuses` im `auth_ok`), nicht dazwischen. Praktisch reicht das: Kommt das
 *    Kind online, während ein Verwalter erreichbar ist, geht die Meldung sofort;
 *    ist der Verwalter noch offline, wartet sie bis zum nächsten Reconnect, bei dem
 *    er es ist. „Kommt an, sobald beide mal zusammen online sind" — mehr verspricht
 *    die Regel nicht.
 *  - **Empfang einer Geräte-Liste** — macht bisher unbekannte Verwalter-Zweitgeräte
 *    erreichbar; danach neu bewerten.
 * Der `presence_update`-Pfad ist zusätzlich verdrahtet (Gürtel und Hosenträger),
 * läuft für den versteckten Client aber real meist ins Leere. Jedes Gerät bekommt
 * so GENAU EINEN Versand, sobald es erreichbar ist — danach steht es in
 * `deliveredTo` und löst nie wieder Verkehr aus. Der Server sieht damit nur den
 * Versand selbst, so wie bei jeder frischen Meldung auch.
 *
 * **Warum der Online-Beleg zählt:** Der Server puffert nichts (372) — ein an ein
 * offline Verwalter-Gerät geschicktes Paket ist einfach weg. Ein Eintrag gilt darum
 * erst dann für ein Gerät als erledigt, wenn er verschickt wurde, WÄHREND dieses
 * Gerät nachweislich online war. Der Beleg ist sein Anwesenheits-Schlüssel: unter
 * 469 ist der sichtbare Status immer `null`, ein mitgelieferter Schlüssel heißt
 * „dieses Gerät ist JETZT online" (dasselbe Signal, an dem die Kontakt-Outbox und
 * `flushCrossOwnerOutbox` hängen).
 *
 * **Keine Obergrenze — die Menge ist strukturell begrenzt.** Wie bei 483h gibt es
 * weder Anzahl- noch Alters-Deckel; die Wachstums-Bremse ist der Dedupe-Schlüssel
 * ({@link relayKey}): pro entschiedener Person ein Hinweis, pro Raum ein
 * Kalender-Eintrag, pro Anbieter ein Cloud-Hinweis. Ein neuer Stand derselben Sache
 * ersetzt den alten. Da nur eigene Kind-Meldungen hier landen (nicht die
 * Fremd-Anfrage, Weg B), kann ein Fremder die Menge nicht von außen aufblähen. Ein
 * Deckel wäre ein Rückschritt: eine gekappte eigene Meldung erreicht den Verwalter nie.
 */

import { loadIdentity, getVerwalter, getSigningKey } from "@/app/auth/identity";
import { sendWakeup } from "@/app/lib/signal/push-wakeup";
import { guardianNotifyTier } from "@/app/lib/guardian-notify-tier";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { guardianRecipients, sealForRecipients } from "@/app/lib/guardian-relay-crypto";
import type { ExpiryRule } from "@/app/lib/delivery-pipeline";
import { loadSpaceJoinWishes } from "@/app/lib/space-join-guardian";
import { loadFskLevel } from "@/app/lib/child-lock";
import { groupAdmission, heldGroupCreation, isGroupAdmittedByGuardian } from "@/app/lib/group-guardian-admission";

/**
 * 1874 G — DIESE WARTESCHLANGE TRÄGT KEINE UHR. Entschieden, mit Grund, in
 * demselben Typ, in dem jede Sorte der Zustell-Tabelle ihre Frist trägt.
 *
 * Sie steht hier und nicht in `DELIVERY_RULES`, weil eine volle Zeile dort DREI
 * Spalten verlangt, die auf sie nicht ehrlich passen: die Ziel-Menge (alle
 * bekannten Verwalter-Geräte, aufgelöst aus Kontakten und Geräte-Listen, nicht
 * über die Empfänger-Tür), der Weckruf (nur bis FSK 6, und die Spalte kennt
 * keine Stufe) und was den Eintrag räumt (weder Quittung noch eigener
 * Sende-Erfolg, sondern: JEDES bekannte Verwalter-Gerät hat ihn, und die
 * Geräte-Listen aller Verwalter sind vollständig). Geraten wird keine davon
 * (**A17**).
 */
export const GUARDIAN_RELAY_EXPIRY: ExpiryRule = {
  ends: "event",
  by: "Jedes bekannte Verwalter-Gerät hat die Meldung (`deliveredTo`), und die Geräte-Listen aller Verwalter sind vollständig — ersatzweise fällt weg, worum die Meldung bittet ({@link relayObjectGone}), oder die Verwalterschaft endet.",
  why: "Eine Uhr wäre hier lautloser Verlust: Diese Meldungen entstehen genau einmal, niemand sieht die Warteschlange, und ein „erneut senden“ gibt es nicht — verfiele eine, erführe der Verwalter nie davon. Die sieben Tage der Tabelle stehen auf „keiner bleibt so lange offline“, und ein Kind-Gerät ist genau das. Was diese Einträge wirklich veralten lässt, ist kein Datum, sondern ihr Gegenstand: eine zurückgezogene Bitte, eine erfüllte Stufe.",
};

const STORE_KEY = localKey("aregoland_pending_guardian_relays", {
  stays: "transport",
  why: "Warteschlange Kind an Verwalter, bis Schlüssel und Verbindung da sind.",
});

/**
 * Eine wartende Bridge-Meldung. `payload` ist der Klartext-Inhalt — er liegt auf
 * dem EIGENEN Gerät des Kindes, das ist kein Server-Wissen; verschlossen wird erst
 * beim Versand (pro Empfänger-Gerät, mit dem dann gültigen Schlüssel).
 */
export interface GuardianRelayItem {
  /** Dedupe-Schlüssel — ein neuer Stand derselben Sache ersetzt den älteren. */
  key: string;
  payload: Record<string, unknown>;
  /** Unix-ms, wann zuletzt eingereiht. */
  createdAt: number;
  /** Geräte-IDs, an die verschickt wurde, WÄHREND das Gerät online war. */
  deliveredTo: string[];
}

/**
 * Geräte-IDs, die gerade nachweislich online sind. Rein flüchtig — Online-Sein ist
 * ein Jetzt-Zustand, nichts zum Aufheben.
 *
 * SCHNAPPSCHUSS, nicht Sammlung: Jede Anwesenheits-Antwort des Servers nennt den
 * vollen Stand aller beobachteten Ziele, darum ERSETZT sie diese Menge. Würde sie
 * nur ergänzen, hielte ein Verwalter, der morgens einmal online war, den ganzen Tag
 * als erreichbar — die Meldung ginge abends ins Leere und wäre als „zugestellt"
 * gelöscht. Genau der stille Verfall, den diese Warteschlange beseitigen soll.
 */
let onlineNow = new Set<string>();

function loadItems(): GuardianRelayItem[] {
  return readLocalList<GuardianRelayItem>(STORE_KEY);
}

/**
 * 1445: `false` = die Warteschlange liegt nicht dauerhaft so da. Der abgelehnte
 * Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), damit ein Einreihen nicht spurlos verschwindet.
 */
function saveItems(items: GuardianRelayItem[]): boolean {
  return writeLocalList(STORE_KEY, items);
}

/** Der Dedupe-Schlüssel einer Meldung — hält die Warteschlange strukturell klein. */
export function relayKey(payload: Record<string, unknown>): string {
  const t = String(payload.t ?? "");
  switch (t) {
    // stranger_request läuft NICHT durch die Outbox (Weg B, 812h) — bewusst nicht behandelt.
    case "child_request_decision":
      return `${t}:${String(payload.from_device_id ?? "")}`;
    // 1129a: `space_join_request` ist die Bitte um Zustimmung zu EINEM Haus —
    // Schlüssel ist darum das Haus, damit ein zweiter Anlauf zum selben Haus den
    // ersten ersetzt statt sich zu stapeln (wie beim Kalender-Abo).
    case "calendar_subscription_request":
    case "child_calendar_subscription":
    case "space_join_request":
      return `${t}:${String(payload.space_id ?? "")}`;
    case "child_cloud_service_added":
      return `${t}:${String(payload.provider ?? "")}`;
    // 1349e: Die Bitte um EINEN gescannten Kontakt — Schlüssel ist darum der
    // Kontakt. Ohne diesen Fall griffe `default` und ein zweiter Scan
    // überschriebe die Bitte um den ersten: das Kind scannt zwei Freunde
    // hintereinander, und der Verwalter sieht nur den zweiten.
    case "contact_scan_request":
      return `${t}:${String(payload.from_device_id ?? "")}`;
    // 1730: The invitation into EXACTLY ONE group — key is the group, so a
    // second invitation to the same group replaces the first, while two
    // different groups both reach the guardian.
    case "group_join_request":
      return `${t}:${String(payload.group_id ?? "")}`;
    // 1730o: one wish to create = one entry; two wishes are two groups.
    case "group_create_request":
      return `${t}:${String(payload.request_id ?? "")}`;
    default:
      return t;
  }
}

/**
 * 1874 G — IST WEGGEFALLEN, WORUM DIESE MELDUNG BITTET?
 *
 * Das Ende, das zu dieser Warteschlange passt. Ihre Einträge veralten nicht
 * nach Tagen ({@link GUARDIAN_RELAY_EXPIRY}), sondern wenn ihre Sache erledigt
 * oder zurückgezogen ist — dann ist die Bitte gegenstandslos, und sie geht mit.
 *
 * **Die Voreinstellung ist BEHALTEN, und zwar aus einer Richtung.** Ein Eintrag
 * zu viel kostet einen Umschlag; ein Eintrag zu wenig heißt, dass der Verwalter
 * nie erfährt, worum sein Kind gebeten hat — und niemand merkt es, weil niemand
 * diese Warteschlange sieht (**P16**). Darum gilt „weg" nur, wo der Gegenstand
 * auf DIESEM Gerät liegt und sein Wegfallen dort ABLESBAR ist. Wo er es nicht
 * ist, steht hier der Satz, warum — nicht das Schweigen (**P14**).
 *
 * Dieselbe Form wie {@link relayKey}, und aus demselben Grund (**A13**): eine
 * Sorte, die niemand einordnet, fällt in den `default` und wird behalten. Dass
 * jede Sorte hier VORKOMMT, hält `tests/guardian-relay-gegenstand.smoke.mjs` —
 * er leitet die Sorten aus `parent-inbox.ts` ab, statt sie abzuschreiben.
 */
export function relayObjectGone(payload: Record<string, unknown>): boolean {
  const t = String(payload.t ?? "");
  switch (t) {
    // Die Bitte um EIN Haus. Der Gegenstand ist der Wunsch, den das Kind auf
    // diesem Gerät führt (`addSpaceJoinWish` direkt neben dem Absenden).
    //
    // Weg ist er NUR, wenn der Wunsch dasteht und ZURÜCKGEZOGEN ist. Fehlt er
    // ganz, wird behalten: das ist auch der Fall „der Speicher hat den Wunsch
    // nicht angenommen" (voller Speicher, `addSpaceJoinWish` gibt `false`) und
    // der Fall eines Alt-Eintrags von vor dem Wunsch-Speicher. Dort die Bitte
    // wegzuwerfen hieße, sie genau dann zu verlieren, wenn ohnehin schon etwas
    // schiefgegangen ist.
    case "space_join_request": {
      const spaceId = String(payload.space_id ?? "");
      if (!spaceId) return false;
      const wunsch = loadSpaceJoinWishes().find((w) => w.spaceId === spaceId);
      return wunsch?.withdrawn === true;
    }
    // Die Bitte um eine Stufe. Erfüllt ist sie, wenn das Konto GENAU auf dieser
    // Stufe steht — dann hat der Verwalter sie längst gesetzt, und die Bitte
    // bittet um nichts mehr.
    //
    // `===` und nicht `>=`: eine Bitte um eine NIEDRIGERE Stufe wäre mit `>=`
    // im selben Atemzug gegenstandslos, in dem sie entsteht, und verschwände
    // sofort.
    case "fsk_request": {
      const stufe = typeof payload.level === "number" ? payload.level : null;
      return stufe !== null && loadFskLevel() === stufe;
    }
    // 1730: The invitation into a group. It asks for nothing any more once this
    // device may take the group in without asking — the guardian already said
    // yes here (`isGroupAdmittedByGuardian`), or the child decides itself now
    // (`groupAdmission() === "self"`, it reached 12). Both are readable on this
    // device.
    //
    // A missing held invitation does NOT count as gone: that is also the case
    // „storage did not take it", and then the guardian's yes is exactly what
    // lets the next invitation or group message through.
    case "group_join_request": {
      const groupId = String(payload.group_id ?? "");
      if (!groupId) return false;
      return isGroupAdmittedByGuardian(groupId) || groupAdmission() === "self";
    }
    // 1730o: The wish to create a group. It is held BEFORE it is sent
    // (`requestGroupCreation` sends nothing that is not stored), so a missing
    // held wish is not a storage failure: the child took it back, or the yes
    // already turned it into a group. Either way it asks for nothing.
    case "group_create_request": {
      const requestId = String(payload.request_id ?? "");
      if (!requestId) return false;
      return heldGroupCreation(requestId) === null;
    }
    // Die übrigen behalten — jede mit ihrem Grund:
    //
    //  - `child_request_decision`, `child_calendar_subscription`,
    //    `child_cloud_service_added`: MELDUNGEN über etwas Geschehenes, keine
    //    Bitten. Was geschehen ist, hört nicht auf, geschehen zu sein; der
    //    Verwalter soll es erfahren, auch wenn das Kind es inzwischen wieder
    //    rückgängig gemacht hat (**R2** — Sichtbarkeit ist die Sache des
    //    Kindes UND des Verwalters, nicht unsere).
    //  - `calendar_subscription_request`: eine Bitte, aber ihr Gegenstand liegt
    //    NICHT auf diesem Gerät — das Kind führt für das Abo keinen eigenen
    //    Wunsch-Speicher (anders als beim Haus-Beitritt). Ablesbar wäre das
    //    Wegfallen erst mit einem solchen Speicher; geraten wird es nicht.
    //  - `contact_scan_request`: dasselbe. Der gescannte Mensch liegt zwar auf
    //    dem Gerät, aber ob er noch „gemeint" ist, steht nirgends — und ein
    //    falsches Ja nähme dem Kind genau die Bitte, die es vor Ort gestellt hat.
    //  - `stranger_request` läuft gar nicht durch diese Warteschlange (Weg B).
    default:
      return false;
  }
}

/**
 * Kennen wir die volle Geräte-Liste JEDES Verwalters? Nur dann darf ein fertig
 * zugestellter Eintrag weg — sonst könnte noch ein Zweitgerät auftauchen, das die
 * Meldung nie gesehen hat. Die Liste teilt jedes Verwalter-Gerät beim ersten
 * direkten P2P-Kontakt (`device-roster-share.ts`), und jedes Konto kündigt sich
 * darin selbst an (`announceSelfDevice`) — auch ein Verwalter mit nur einem Gerät
 * liefert also irgendwann eine Liste. Bis dahin wartet der Eintrag.
 */
function rostersComplete(): boolean {
  const guardians = getVerwalter();
  if (!guardians.length) return false;
  return guardians.every((g) => getContactDevices(g).length > 0);
}

/**
 * Meldung einreihen. Ein bestehender Eintrag mit demselben Schlüssel wird ersetzt
 * (neuer Stand derselben Sache) — inklusive seiner Zustell-Historie, denn der
 * Inhalt ist ein anderer und muss erneut raus.
 */
export function enqueueGuardianRelay(payload: Record<string, unknown>): boolean {
  const key = relayKey(payload);
  if (!key) return false;
  const items = loadItems().filter((i) => i.key !== key);
  items.push({ key, payload, createdAt: Date.now(), deliveredTo: [] });
  return saveItems(items);
}

/**
 * Übernimmt den vollen Anwesenheits-Stand und stößt den Versand an. Gerufen aus dem
 * Anwesenheits-Pfad (`auth_ok` / `presence_update`) mit ALLEN gerade online
 * belegten Zielen — wer nicht dabei ist, gilt ab jetzt als offline.
 */
export function noteGuardianPresence(onlineDeviceIds: string[]): void {
  onlineNow = new Set(onlineDeviceIds.filter(Boolean));
  void flushGuardianRelayOutbox();
}

/**
 * Läufe streng nacheinander. Mehrere Anlässe können dicht beieinander liegen (ein
 * Verwalter-Gerät geht online, während eine Geräte-Liste ankommt); liefen die Läufe
 * parallel, läsen beide dieselbe Zustell-Historie, bevor einer sie schreibt — und
 * dieselbe Meldung ginge doppelt raus. Der Empfänger fasst Doppel zwar zusammen,
 * aber doppelter Verkehr ist genau das Muster, das hier keiner sehen soll.
 */
let flushChain: Promise<void> = Promise.resolve();

export function flushGuardianRelayOutbox(): Promise<void> {
  flushChain = flushChain.then(() => runFlush()).catch(() => { /* nächster Anlass */ });
  return flushChain;
}

/**
 * Verschickt, was verschickbar ist: für jeden wartenden Eintrag die Verwalter-
 * Geräte, die (a) einen Schlüssel haben, (b) gerade online sind und (c) den
 * Eintrag noch nicht bekommen haben. Ein Eintrag verschwindet erst, wenn ihn jedes
 * bekannte Verwalter-Gerät hat UND wir die Geräte-Listen aller Verwalter kennen.
 *
 * Best-effort und still: Ist die WS zu oder kein Schlüssel da, passiert nichts —
 * der Eintrag bleibt liegen und kommt beim nächsten Anlass erneut dran.
 */
async function runFlush(): Promise<void> {
  if (!loadItems().length) return;
  // 1874 G: Erst das Ende am Gegenstand — und zwar VOR jedem Ausstieg unten.
  // Eine zurückgezogene Bitte soll auch dann verschwinden, wenn gerade kein
  // Verwalter erreichbar ist; sonst hinge ihr Wegfallen daran, dass jemand
  // online ist.
  pruneGoneRelays();
  const identity = loadIdentity();
  if (!identity?.deviceId) return;

  const recipients = guardianRecipients();
  if (!recipients.length) return;
  const complete = rostersComplete();

  for (const item of loadItems()) {
    // Wer fehlt noch — und von denen: wer ist gerade wirklich erreichbar? Der Server
    // puffert nichts (372), an ein offline Gerät zu senden wäre ins Leere.
    const missing = recipients.filter((r) => !item.deliveredTo.includes(r.deviceId));
    const reachable = missing.filter((r) => onlineNow.has(r.deviceId));

    if (reachable.length) {
      // Verschlossen wird für ALLE bekannten Verwalter-Geräte, nicht nur für die
      // gerade fehlenden: Die Zahl der Umschläge ist damit dieselbe wie bei einer
      // frischen Meldung. Nur für die Fehlenden zu verschließen wäre für den Server
      // ein ablesbarer Zähler — „weniger Umschläge als Geräte ⇒ hier wurde etwas
      // nachgereicht, da lag also was". Die Zusatz-Umschläge kosten nichts: der
      // Empfänger fasst Doppel ohnehin zusammen.
      const sealed = await sealForRecipients(recipients, {
        ...item.payload,
        child_id: identity.deviceId,
      });
      // WS erst NACH dem Verschließen holen — der Krypto-Schritt ist asynchron.
      const ws: WebSocket | null =
        (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
      if (sealed.length === recipients.length && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "guardian_relay", sealed }));
          // Erledigt ist nur, wer erreichbar WAR — für die anderen wartet der
          // Eintrag weiter. Frisch laden und zurückschreiben, statt einen über den
          // Krypto-Schritt gehaltenen Schnappschuss zu speichern: währenddessen kann
          // eine neue Meldung eingereiht worden sein, die sonst verloren ginge.
          markDelivered(item.key, reachable.map((r) => r.deviceId));
        } catch {
          /* Versand fehlgeschlagen — Eintrag bleibt liegen */
        }
      }
      // sealed.length < recipients.length: ein Schlüssel war unbrauchbar. Dann geht
      // NICHTS raus und nichts wird markiert — sonst gälte ein Gerät als bedient,
      // das nie einen Umschlag bekam (und die Umschlag-Zahl wäre wieder ein Zähler).
    }

    // 873s (FSK-Treppe, Aras-Entscheidung): Verwalter, die NICHT erreichbar sind,
    // inhaltsfrei wecken — aber nur bei einem Kind bis FSK 6. Dort darf das Kind
    // solche Dinge nicht allein entscheiden, es hängt an der Verwalter-Freigabe;
    // der Verwalter muss also sofort davon erfahren, auch wenn er offline ist.
    // Ab FSK 12 ist die Meldung reine Information (kein Weck-Ruf), ab FSK 16 wird
    // ohnehin nichts gesendet.
    //
    // Der Eintrag bleibt in der Warteschlange liegen und geht raus, sobald der
    // Verwalter online kommt — der Weck-Ruf beschleunigt genau das. Er trägt KEINEN
    // Inhalt (nur `kind`), der Server puffert nichts (eiserne Regel).
    //
    // Bewusst NACH dem Sende-Versuch: wer gerade erreichbar war, ist schon bedient
    // und wird nicht geweckt.
    if (guardianNotifyTier() === "wake") {
      try {
        const stillMissing = missing.filter((r) => !onlineNow.has(r.deviceId));
        if (stillMissing.length) {
          const key = getSigningKey(identity);
          for (const r of stillMissing) {
            void sendWakeup(identity.deviceId, key, r.deviceId, identity.publicKeyJwk, "family");
          }
        }
      } catch {
        /* Wecken ist best-effort — nie den Flush der Warteschlange gefährden. */
      }
    }

    if (complete) removeIfComplete(item.key, recipients.map((r) => r.deviceId));
  }
}

/**
 * 1874 G: Die Einträge streichen, deren Gegenstand weg ist ({@link relayObjectGone}).
 * Frisch laden, ändern, speichern — wie jede andere Änderung an dieser Liste.
 */
function pruneGoneRelays(): void {
  const items = loadItems();
  const bleiben = items.filter((i) => !relayObjectGone(i.payload));
  if (bleiben.length !== items.length) saveItems(bleiben);
}

/** Zustell-Historie fortschreiben — frisch laden, ändern, speichern (kein Lost Update). */
function markDelivered(key: string, deviceIds: string[]): void {
  const items = loadItems();
  const item = items.find((i) => i.key === key);
  if (!item) return;
  item.deliveredTo = [...new Set([...item.deliveredTo, ...deviceIds])];
  saveItems(items);
}

/** Eintrag streichen, sobald ihn jedes bekannte Verwalter-Gerät hat. */
function removeIfComplete(key: string, deviceIds: string[]): void {
  const items = loadItems();
  const item = items.find((i) => i.key === key);
  if (!item) return;
  if (!deviceIds.every((id) => item.deliveredTo.includes(id))) return;
  saveItems(items.filter((i) => i.key !== key));
}

/** Nur für Tests/Diagnose: was wartet gerade? */
export function loadGuardianRelays(): GuardianRelayItem[] {
  return loadItems();
}

/** Nur für Tests: den flüchtigen Online-Zustand zurücksetzen. */
export function resetGuardianRelayOnlineState(): void {
  onlineNow = new Set();
}
