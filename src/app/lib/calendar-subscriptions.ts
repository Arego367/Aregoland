/**
 * Community-Kalender — Privacy-Preserving Subscriptions (Aufgabe 1082)
 *
 * Eltern/Mitglieder können Kalender-Feeds öffentlicher Räume abonnieren —
 * ohne Mitgliedschaft im Raum, ohne Identitäts-Auflösung server-seitig.
 *
 * Server kennt nur Token → space_id, nie Token → device_id.
 * Abos sind read-only — Subscriber kann nichts in den Layer schreiben.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import { notifyGuardiansOfChildCalendarSubscription, requestCalendarSubscriptionApproval, type ChildCalendarSubscriptionAction, type GuardianRelaySent } from "@/app/lib/parent-inbox";
import { joinCalSubRoom, leaveCalSubRoom } from "@/app/lib/calendar-subscription-socket";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { sendGuardianDelivery, calendarDeliveryKey, loadGuardianDeliveries } from "@/app/lib/guardian-delivery-outbox";
import { noteCalendarRevokeSent, reportedCalendarSubs, revokedSinceReport } from "@/app/lib/guardian-child-calendar-subs";
import { calendarApprovalSignedData, calendarRevokeSignedData } from "@/app/lib/guardian-grant-signing";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { getSessionToken } from "@/app/auth/session-token";

/**
 * Aufgabe 154k: Kalender-Abos folgen der FSK-Treppe (Aras-Regel). Ein Kind darf
 * einen Raum-Kalender erst ab FSK 12 selbst abonnieren — bei FSK 0/6 ist der
 * anonyme Abo-Pfad gesperrt (würde sonst die Eltern-Freigabe sichtbarer Räume
 * `visibleSpaceIds`, 5.30, umgehen). Nicht-Kind-Konten sind nie blockiert.
 * Die Verwalter-Sichtbarkeit (FSK 12: Verwalter sieht; FSK 16: Verwalter merkt
 * nichts) ist in 154l gebaut. Für FSK 0/6 gibt es bewusst KEINEN Anfrage-/
 * Genehmigungs-Weg (Aras-Entscheidung 154o: „FSK 6 darf gar nicht — keine
 * Anfragen, keine Wünsche"): das Kind sieht ausschließlich die vom Verwalter
 * explizit über `visibleSpaceIds` zugewiesenen Räume-Kalender, keine fremden/
 * öffentlichen.
 *
 * Aufgabe 154q (Aras-Entscheidung, ersetzt 154o): Der DIREKTE Abo-Pfad bleibt
 * für FSK < 12 gesperrt (diese Funktion) — aber statt eines harten Blocks darf
 * das Kind den Knopf drücken und daraus wird eine Anfrage an die Verwalter
 * (`requestCalendarSubscriptionApproval`). Erst nach signierter Verwalter-
 * Freigabe legt das Kind-Gerät das Abo über `applyApprovedCalendarSubscription`
 * an (umgeht diesen Riegel bewusst). So bleibt das selbst-initiierte Abo
 * gesperrt, das genehmigte Abo ist erlaubt.
 */
export function isChildCalendarSubscribeBlocked(): boolean {
  return isChildAccount() && loadFskLevel() < 12;
}

/**
 * 154q — Ein Kind unter FSK 12 darf nicht selbst abonnieren, aber den Knopf als
 * ANFRAGE an die Verwalter nutzen. Gleiche Schwelle wie der Block; getrennte
 * Funktion fürs UI, damit der Knopf bei FSK < 12 sichtbar bleibt (als „anfragen").
 */
export function isChildCalendarSubscribeRequiresApproval(): boolean {
  return isChildAccount() && loadFskLevel() < 12;
}

/**
 * 154q — Knopf-Handler für ein FSK-<12-Kind: schickt eine Abo-Anfrage an die
 * Verwalter (kein Abo wird angelegt). Der Verwalter genehmigt in FamilyTab; erst
 * dann landet das Abo via `applyApprovedCalendarSubscription` auf dem Kind-Gerät.
 */
export function requestChildCalendarSubscription(space: { id: string; name: string }): GuardianRelaySent {
  return requestCalendarSubscriptionApproval({ spaceId: space.id, spaceName: space.name });
}

/**
 * 154l — Verwalter-Sichtbarkeit der FSK-Treppe (Aras-Regel aus 154k):
 * - FSK 12: Kind abonniert selbst, der Verwalter SIEHT es -> Hinweis senden.
 * - FSK 16+: Kind abonniert selbst, der Verwalter merkt NICHTS -> kein Hinweis.
 * - Nicht-Kind-Konten: nie ein Hinweis.
 * Genau bei FSK == 12 wird der reine Sichtbarkeits-Hinweis ausgelöst.
 */
function notifyGuardiansIfFsk12(action: ChildCalendarSubscriptionAction, spaceId: string, spaceName: string): void {
  if (isChildAccount() && loadFskLevel() === 12) {
    notifyGuardiansOfChildCalendarSubscription({ action, spaceId, spaceName });
  }
}

const BASE = (import.meta as any).env?.VITE_SIGNALING_HTTP_URL ?? "";
const JSON_HEADERS = { "Content-Type": "application/json" } as const;

export const SUBSCRIPTIONS_KEY = localKey("aregoland_calendar_subscriptions", {
  stays: "unserved",
  why: "Das Abo eines Haus-Kalenders samt Server-Token liegt nur auf dem Gerät, auf dem abonniert wurde.",
});
export const SUBSCRIBED_EVENTS_KEY = localKey("aregoland_calendar_subscribed_events", {
  stays: "cache",
  why: "Zwischenspeicher der Termine aus dem Abo-Feed, jederzeit vom Server neu ladbar.",
});
export const SUBSCRIPTIONS_CHANGED_EVENT = "aregoland:calendar-subscriptions-changed";

export interface CalendarSubscription {
  spaceId: string;
  spaceName: string;
  spaceColor: string;
  subToken: string;
  subscribedAt: string;
  lastSyncedAt: string | null;
  visible: boolean;
  /**
   * 154q: true, wenn dieses Abo von einem Verwalter für ein FSK-<12-Kind
   * freigegeben wurde. Solche Abos überleben den `clearChildSubscriptions`-
   * Aufräumlauf (der selbst-angelegte Abos eines Kindes unter FSK 12 abräumt).
   */
  guardianApproved?: boolean;
  /**
   * 2944y: die eigene Altersstufe beim Abonnieren. Der Server prüft beim
   * Abholen die Stufe, die er beim Abonnieren gespeichert hat — sinkt sie
   * danach auf diesem Gerät (Verwalter stellt 6 → 0, Profilwechsel), abonniert
   * `fetchSubscriptionFeed` neu, damit der Server mit der neuen Stufe prüft.
   */
  fskLevel?: number;
  /**
   * 2944c #11: seit wann der Feed mit 404 antwortet (Haus ruht oder ist
   * aufgeräumt). Das Abo bleibt dabei bestehen — auch ein vom Verwalter
   * freigegebenes —, nur seine zwischengespeicherten Termine fallen weg.
   * Antwortet der Feed wieder, verschwindet die Markierung.
   */
  unavailableSince?: string;
}

export interface SubscribedEvent {
  post_id: string;
  title: string;
  event_date: string;       // YYYY-MM-DD
  event_time: string | null;
  event_location: string | null;
  updated_at: string;
  // Aufgabe 1161: erweiterte Felder für RFC-5545-treuen externen CalDAV-Feed.
  // Bleiben für 5.31-interne Subscriber optional — alte Snapshots ohne diese
  // Felder bleiben kompatibel.
  event_end_time?: string | null;
  description?: string | null;
  rrule?: string | null;
}

// ── Storage ──────────────────────────────────────────────────────────────────

export function loadSubscriptions(): CalendarSubscription[] {
  try {
    const raw = localStorage.getItem(SUBSCRIPTIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Abos ablegen. `false` = der Speicher hat es nicht angenommen (1445).
 *
 * Der Rückgabewert zählt beim ANLEGEN: `internalSubscribe` gibt dann `null`
 * zurück, woraus die Oberfläche „Abo konnte nicht angelegt werden" macht — ohne
 * das stünde ein Abo auf dem Schirm, das nirgends liegt, und der Server-Token
 * dazu wäre verwaist, weil ihn niemand mehr kennt (**P16**).
 *
 * Bewusst ein Rückgabewert und KEIN geworfener Fehler: Entfernen und
 * Sichtbarkeit-Umschalten rufen dieselbe Stelle aus einem Knopf heraus und ohne
 * Fangnetz. Ein Wurf risse dort die Oberfläche mit (**Schritt F dieses
 * Deckblatts**) — und beide schreiben ohnehin nicht MEHR als vorher da stand.
 */
export function saveSubscriptions(subs: CalendarSubscription[]): boolean {
  const ok = writeLocal(SUBSCRIPTIONS_KEY, JSON.stringify(subs));
  notifySubscriptionsChanged();
  return ok;
}

function notifySubscriptionsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SUBSCRIPTIONS_CHANGED_EVENT));
}

export function subscribeSubscriptionsChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => handler();
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === SUBSCRIPTIONS_KEY || ev.key === SUBSCRIBED_EVENTS_KEY || ev.key === null) handler();
  };
  window.addEventListener(SUBSCRIPTIONS_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SUBSCRIPTIONS_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

// Events pro Raum (nicht pro Token — der Raum ist die Identität für den Kalender)
type EventStore = Record<string, SubscribedEvent[]>;

export function loadSubscribedEvents(): EventStore {
  try {
    return JSON.parse(localStorage.getItem(SUBSCRIBED_EVENTS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function saveSubscribedEventsForSpace(spaceId: string, events: SubscribedEvent[]): void {
  const all = loadSubscribedEvents();
  all[spaceId] = events;
  writeLocal(SUBSCRIBED_EVENTS_KEY, JSON.stringify(all));
  notifySubscriptionsChanged();
}

/**
 * 1197t: Das Abo eines Hauses GANZ vergessen — Datensatz UND Termine.
 *
 * `deleteSubscribedEventsForSpace` räumt nur die Termine. Bleibt der Abo-Datensatz
 * stehen (`spaceId`, `spaceName`, `spaceColor`, `subToken`), holt sich der Kalender
 * die Termine beim nächsten Öffnen selbst zurück: `CalendarScreen` pollt alle Abos,
 * und der Server-Feed prüft nur das Token, nie eine Mitgliedschaft. Nach einem
 * Rauswurf stand das Haus damit kurz darauf wieder da — unter seinem Namen, als
 * eigene Kalender-Ebene. Darum ruft `space-purge.ts` DIESE Funktion.
 *
 * Bewusst OHNE Server-Abmeldung (anders als {@link unsubscribeFromSpaceCalendar}):
 * das Räumen soll nichts nach außen tun, und der Verwalter-Hinweis eines
 * FSK-12-Kindes gehört zu einer bewussten Abmeldung, nicht zum Aufräumen. Dass das
 * Token am Server weiterlebt, ist eine eigene Sache (Feed ohne Mitgliedschafts-
 * Prüfung, Deckblatt 1262).
 */
export function forgetSpaceSubscription(spaceId: string): void {
  if (!spaceId) return;
  const subs = loadSubscriptions();
  if (subs.some(s => s.spaceId === spaceId)) {
    saveSubscriptions(subs.filter(s => s.spaceId !== spaceId));
  }
  deleteSubscribedEventsForSpace(spaceId);
}

export function deleteSubscribedEventsForSpace(spaceId: string): void {
  const all = loadSubscribedEvents();
  if (all[spaceId]) {
    delete all[spaceId];
    writeLocal(SUBSCRIBED_EVENTS_KEY, JSON.stringify(all));
    notifySubscriptionsChanged();
  }
}

// ── API ──────────────────────────────────────────────────────────────────────

/**
 * Interner Abo-Kern (ohne FSK-Block, ohne Verwalter-Hinweis). Legt das Abo an,
 * räumt einen alten Token desselben Raums ab und joint den cal-sub-Room.
 * Der `guardianApproved`-Flag markiert vom Verwalter freigegebene Kind-Abos
 * (154q), die `clearChildSubscriptions` nicht abräumt.
 */
async function internalSubscribe(
  space: { id: string; name: string; color?: string },
  opts?: { guardianApproved?: boolean; refused?: { value: boolean } },
): Promise<CalendarSubscription | null> {
  try {
    // Vorhandenes Abo desselben Raums merken — beim Re-Subscribe (z.B. nach
    // Cache-Verlust) muss dessen ALTER Token serverseitig gelöscht werden,
    // sonst bleibt pro Mal eine verwaiste Zeile in calendar_subscriptions liegen.
    const previous = loadSubscriptions().find(s => s.spaceId === space.id) ?? null;
    // 2944r: Der Server prüft die Stufe des Kontos gegen das Haus, bevor er die
    // Termine mitschickt — dafür braucht er die belegte Sitzung. Gespeichert
    // wird bei ihm nur die Stufe, nicht das Gerät.
    const sessionToken = getSessionToken();
    if (!sessionToken) return null;
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(space.id)}/subscribe`, {
      method: "POST",
      headers: { ...JSON_HEADERS, "x-session-token": sessionToken },
      body: "{}",
    });
    if (!res.ok) {
      // 2944y: 403 = der Server lässt dieses Konto nicht an das Haus (Stufe).
      if (res.status === 403 && opts?.refused) opts.refused.value = true;
      return null;
    }
    const data = await res.json();
    if (!data?.sub_token) return null;
    const sub: CalendarSubscription = {
      spaceId: space.id,
      spaceName: space.name,
      spaceColor: space.color || "blue",
      subToken: String(data.sub_token),
      subscribedAt: new Date().toISOString(),
      lastSyncedAt: new Date().toISOString(),
      visible: true,
      guardianApproved: opts?.guardianApproved || undefined,
      fskLevel: loadFskLevel(),
    };
    const subs = loadSubscriptions().filter(s => s.spaceId !== space.id);
    subs.push(sub);
    // 1445: Liegt das Abo nicht, gibt es kein Abo — sonst zeigte die Liste
    // eines an, das nach dem nächsten Start weg ist, und der Server-Token
    // bliebe verwaist stehen.
    if (!saveSubscriptions(subs)) return null;
    // Alten Token serverseitig abräumen (nur wenn er sich vom neuen unterscheidet).
    // Best-effort: Fehler ignorieren, das neue Abo steht ohnehin schon.
    if (previous && previous.subToken !== sub.subToken) {
      try {
        await fetch(`${BASE}/spaces/${encodeURIComponent(space.id)}/subscribe/${encodeURIComponent(previous.subToken)}`, {
          method: "DELETE",
          headers: JSON_HEADERS,
        });
      } catch { /* ignore */ }
    }
    if (Array.isArray(data.events)) saveSubscribedEventsForSpace(space.id, data.events);
    // Aufgabe 155j (Option B): Den frischen cal-sub-Room über die GETRENNTE,
    // anonyme Abo-Verbindung joinen — NICHT über die angemeldete Haupt-WS. So
    // sieht die angemeldete Leitung nie ein Abo-Token, der Server kann Identität
    // und Abo zur Laufzeit nicht mehr verknüpfen (Privacy-Härtung, siehe
    // calendar-subscription-socket.ts). Live-Pushes kommen sofort an.
    joinCalSubRoom(sub.subToken);
    return sub;
  } catch {
    return null;
  }
}

/** Abonniert einen öffentlichen Raum-Kalender. Server vergibt opaken Token. */
export async function subscribeToSpaceCalendar(space: { id: string; name: string; color?: string }): Promise<CalendarSubscription | null> {
  // Aufgabe 154k: Kind-Konten unter FSK 12 dürfen keine eigenen Kalender-Abos
  // anlegen — die Eltern-Freigabe (visibleSpaceIds, 5.30) würde sonst über den
  // anonymen Abo-Pfad umgangen. Ab FSK 12 darf das Kind selbst abonnieren.
  // Defensiver Riegel zusätzlich zum FSK-abhängigen UI-Button (der bei FSK < 12
  // stattdessen eine Verwalter-Anfrage auslöst, 154q).
  if (isChildCalendarSubscribeBlocked()) return null;
  const sub = await internalSubscribe(space);
  if (!sub) return null;
  // 154l: FSK-12-Kind — Verwalter über das neue Abo informieren (rein
  // informativ; FSK 16+ bleibt still).
  notifyGuardiansIfFsk12("subscribed", space.id, space.name);
  return sub;
}

/**
 * 154q — Kind-Seite: Eine vom Verwalter signiert freigegebene Abo-Anfrage eines
 * FSK-<12-Kindes umsetzen. Legt das Abo an (umgeht den FSK-Block bewusst, weil
 * die Freigabe vom Verwalter kommt) und markiert es als `guardianApproved`,
 * damit der Aufräumlauf es nicht entfernt. Die Echtheit der Verwalter-Signatur
 * wird VOR diesem Aufruf geprüft (use-child-actions.ts `handleChildCalendarSubApproved`).
 * Kein Verwalter-Hinweis — der Verwalter hat das Abo selbst veranlasst.
 */
export async function applyApprovedCalendarSubscription(space: { id: string; name: string; color?: string }): Promise<CalendarSubscription | null> {
  return internalSubscribe(space, { guardianApproved: true });
}

/** Beendet ein Abo (Server-side + lokal). */
export async function unsubscribeFromSpaceCalendar(spaceId: string): Promise<boolean> {
  const subs = loadSubscriptions();
  const sub = subs.find(s => s.spaceId === spaceId);
  if (!sub) return true;
  try {
    await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscribe/${encodeURIComponent(sub.subToken)}`, {
      method: "DELETE",
      headers: JSON_HEADERS,
    });
  } catch {
    // Server-Fehler ignorieren — lokale Bereinigung trotzdem durchziehen.
  }
  saveSubscriptions(subs.filter(s => s.spaceId !== spaceId));
  deleteSubscribedEventsForSpace(spaceId);
  // 154l: FSK-12-Kind — Verwalter über das beendete Abo informieren (FSK 16+ still).
  notifyGuardiansIfFsk12("unsubscribed", spaceId, sub.spaceName);
  return true;
}

/** Pollt den Server-Feed für ein bestehendes Abo und aktualisiert lokalen Cache. */
export async function fetchSubscriptionFeed(sub: CalendarSubscription): Promise<SubscribedEvent[] | null> {
  // 2944r: Ein Kind unter 12 lädt keinen Feed, den der Verwalter nicht
  // freigegeben hat — auch nicht in dem Moment zwischen Start (Abruf beim
  // Verbinden / beim Öffnen des Kalenders) und dem Abräumen durch
  // clearChildSubscriptions.
  if (isChildCalendarSubscribeBlocked() && !sub.guardianApproved) return null;
  // 2944y: Stufe seit dem Abonnieren gesunken → neu abonnieren statt mit der
  // alten, höheren Stufe weiter abzuholen. Verweigert der Server (403), geht
  // das Abo samt Terminen weg; ohne Netz bleibt es und wird nichts geladen.
  // 2944ab: Ein Abo von vor 2944 trägt keine Stufe — auch beim Server nicht,
  // der es darum ungeprüft weiter beliefert. Es wird hier einmal neu abonniert
  // (mit Sitzung): danach liegt die Stufe auf beiden Seiten.
  if (typeof sub.fskLevel !== "number" || loadFskLevel() < sub.fskLevel) {
    const refused = { value: false };
    const again = await internalSubscribe(
      { id: sub.spaceId, name: sub.spaceName, color: sub.spaceColor },
      { guardianApproved: sub.guardianApproved, refused },
    );
    if (again) return loadSubscribedEvents()[sub.spaceId] ?? [];
    if (refused.value) {
      try {
        await fetch(`${BASE}/spaces/${encodeURIComponent(sub.spaceId)}/subscribe/${encodeURIComponent(sub.subToken)}`, {
          method: "DELETE",
          headers: JSON_HEADERS,
        });
      } catch { /* best effort */ }
      saveSubscriptions(loadSubscriptions().filter(s => s.spaceId !== sub.spaceId));
      deleteSubscribedEventsForSpace(sub.spaceId);
    }
    return null;
  }
  try {
    const url = `${BASE}/spaces/${encodeURIComponent(sub.spaceId)}/calendar-feed?token=${encodeURIComponent(sub.subToken)}`;
    const res = await fetch(url);
    if (res.status === 403) {
      // Token ungültig → Abo lokal entfernen, sonst bleibt es als Geist-Eintrag
      saveSubscriptions(loadSubscriptions().filter(s => s.spaceId !== sub.spaceId));
      deleteSubscribedEventsForSpace(sub.spaceId);
      return null;
    }
    if (res.status === 404) {
      // 2944c #11: 404 heisst auch „Haus ruht / ist aufgeräumt" — kein Beweis,
      // dass das Abo ungültig ist. Vorher wurde es dauerhaft gelöscht, auch das
      // vom Verwalter freigegebene eines Kindes unter 12 (das Kind kann es
      // nicht selbst neu anlegen). Jetzt: als nicht erreichbar markieren, die
      // veralteten Termine räumen, das Abo behalten.
      const subs = loadSubscriptions();
      if (subs.some(s => s.spaceId === sub.spaceId && !s.unavailableSince)) {
        saveSubscriptions(subs.map(s => s.spaceId === sub.spaceId ? { ...s, unavailableSince: new Date().toISOString() } : s));
      }
      deleteSubscribedEventsForSpace(sub.spaceId);
      return null;
    }
    if (!res.ok) return null;
    const data = await res.json();
    const events: SubscribedEvent[] = Array.isArray(data?.events) ? data.events : [];
    saveSubscribedEventsForSpace(sub.spaceId, events);
    // lastSyncedAt aktualisieren
    const subs = loadSubscriptions().map(s => {
      if (s.spaceId !== sub.spaceId) return s;
      const { unavailableSince: _gone, ...rest } = s;
      return { ...rest, lastSyncedAt: new Date().toISOString() };
    });
    saveSubscriptions(subs);
    return events;
  } catch {
    return null;
  }
}

/** Sichtbarkeit eines abonnierten Layers togglen. */
export function toggleSubscriptionVisibility(spaceId: string): void {
  const subs = loadSubscriptions().map(s =>
    s.spaceId === spaceId ? { ...s, visible: !s.visible } : s,
  );
  saveSubscriptions(subs);
}

/** Alle Abos refreshen (z.B. beim App-Start oder nach WS-Ping). */
export async function refreshAllSubscriptions(): Promise<void> {
  const subs = loadSubscriptions();
  await Promise.all(subs.map(s => fetchSubscriptionFeed(s)));
}

/**
 * Aufgabe 154h/154k: Räumt Kalender-Abos auf einem Kind-Gerät unter FSK 12 ab.
 * Wird ein Konto (nachträglich) zum Kind-Konto oder bleibt es unter FSK 12,
 * sollen vorhandene, selbst angelegte Abos verschwinden — der anonyme Abo-Pfad
 * darf die Eltern-Freigabe (5.30) nicht aushebeln. No-Op für Nicht-Kind-Konten
 * und für Kinder ab FSK 12 (die dürfen selbst abonnieren). Server-DELETE
 * best-effort; lokale Bereinigung zieht in jedem Fall durch.
 */
export async function clearChildSubscriptions(): Promise<void> {
  if (!isChildCalendarSubscribeBlocked()) return;
  const subs = loadSubscriptions();
  // 154q: Vom Verwalter freigegebene Abos (guardianApproved) bleiben erhalten —
  // sie sind die ausdrückliche Eltern-Freigabe und dürfen NICHT abgeräumt werden.
  // Nur selbst-angelegte (nicht freigegebene) Abos eines FSK-<12-Kindes fliegen raus.
  const toRemove = subs.filter(s => !s.guardianApproved);
  const toKeep = subs.filter(s => s.guardianApproved);
  if (toRemove.length === 0) return;
  await Promise.all(toRemove.map(async (s) => {
    try {
      await fetch(`${BASE}/spaces/${encodeURIComponent(s.spaceId)}/subscribe/${encodeURIComponent(s.subToken)}`, {
        method: "DELETE",
        headers: JSON_HEADERS,
      });
    } catch { /* ignore — lokale Bereinigung reicht */ }
  }));
  writeLocal(SUBSCRIPTIONS_KEY, JSON.stringify(toKeep));
  // Event-Cache der entfernten Räume bereinigen, die behaltenen unangetastet lassen.
  const events = loadSubscribedEvents();
  for (const s of toRemove) delete events[s.spaceId];
  writeLocal(SUBSCRIBED_EVENTS_KEY, JSON.stringify(events));
  notifySubscriptionsChanged();
}

/**
 * 154q — Verwalter-Seite: Genehmigt eine Kalender-Abo-Anfrage eines FSK-<12-
 * Kindes. Mirror des Kontakt-Freigabe-Pfads (`approveContactForChild`): der
 * Verwalter signiert `child_id + 'approve_calendar_sub' + space_id + timestamp
 * + space_name_encrypted` mit dem Identitäts-Schlüssel und schickt sie an
 * `/child-settings/approve-
 * calendar-subscription`. Der Server prüft Signatur + Verwalter-Beziehung und
 * pusht die signierte Freigabe ans Kind-Gerät (WS oder Offline-Queue). Das Kind
 * verifiziert die Signatur erneut, bevor es das Abo anlegt — der offene Inbox-
 * Relay authentifiziert den Absender nicht, die Signatur ist die einzige
 * Echtheitsgarantie.
 */
export async function approveCalendarSubscriptionForChild(args: {
  identity: UserIdentity;
  childId: string;
  spaceId: string;
  spaceName: string;
  /**
   * 368c: Identitäts-Public-Key des Kindes (PWCv1-Anker, über
   * `getChildPublicKey`). Damit wird der Raum-Name Ende-zu-Ende
   * fürs Kind verschlüsselt, sodass der Server ihn nicht im Klartext sieht.
   * Fehlt er, wird der Name weggelassen (das Kind fällt auf die Raum-ID zurück)
   * — niemals als Klartext gesendet.
   */
  childPublicKeyJwk?: JsonWebKey | null;
}): Promise<boolean> {
  const { identity, childId, spaceId, spaceName, childPublicKeyJwk } = args;
  try {
    const ts = new Date().toISOString();
    // Erst verschlüsseln, DANN signieren: der Ciphertext ist Teil des signierten
    // Strings (siehe unten), muss also vorher feststehen.
    let spaceNameEncrypted = "";
    if (childPublicKeyJwk && spaceName) {
      try {
        spaceNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, spaceName);
      } catch {
        spaceNameEncrypted = "";
      }
    }
    // Der verschlüsselte Raum-Name gehört IN die Signatur — wie bei der
    // Kontakt-Freigabe (contact-grants.ts). Sonst könnte der Server einen echten
    // Namens-Blob aus einer anderen Freigabe an dieses Kind umhängen, ohne die
    // Signatur zu brechen. Der leere Ciphertext ('') wird mitsigniert.
    const sig = await signData(getSigningKey(identity), calendarApprovalSignedData(childId, spaceId, ts, spaceNameEncrypted));
    const res = await fetch(`/child-settings/approve-calendar-subscription`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        parent_id: identity.deviceId,
        child_id: childId,
        space_id: spaceId,
        space_name_encrypted: spaceNameEncrypted,
        // 467: Verwalter-Public-Key mitschicken (self-zertifizierend gegen
        // parent_id), falls das Kind den Verwalter nicht als Kontakt kennt —
        // sonst scheiterte die Signaturprüfung still und das Abo kam nie an.
        parent_public_key_jwk: identity.publicKeyJwk,
        signature: sig,
        timestamp: ts,
      }),
    });
    // 483h: Kein Server-Offline-Puffer mehr (guardian_settings_sync). Die Freigabe
    // wird lokal gehalten und über den Inbox-Relay (Hold-und-Pull, Weck-Ruf +
    // Backoff) ans Kind geschickt, bis es quittiert — auch wenn es offline ist.
    // 368c: Der Relay reicht das Paket UNVERSCHLÜSSELT über den Server durch — ein
    // Klartext-Name wäre für ihn lesbar. Der Raum-Name reist hier deshalb nur als
    // Ciphertext, und der ist oben mitsigniert (weder les- noch austauschbar).
    // Ohne Kind-Schlüssel bleibt der Name weg und das Kind zeigt die Raum-ID, bis
    // der Schlüssel gelernt ist (374).
    if (res.ok) {
      sendGuardianDelivery(childId, calendarDeliveryKey(spaceId), {
        type: "child_calendar_sub_approved",
        parent_id: identity.deviceId,
        child_id: childId,
        space_id: spaceId,
        space_name_encrypted: spaceNameEncrypted,
        parent_public_key_jwk: identity.publicKeyJwk,
        signature: sig,
        timestamp: ts,
      });
    }
    // 1375h/i: Der Vorgang kommt in den eigenen Verlauf; beim Kind entsteht er
    // aus dem Freigabe-Paket, das es ohnehin bekommt und prüft. Der Raum-Name
    // bleibt wie bisher allein hier (368g, Weg A) — der Server sieht ihn nie.
    if (res.ok) {
      noteGuardianAction(identity, childId, "calendar_sub_approval", "approve_calendar_sub", {
        detail: spaceName || "",
        signedTimestamp: ts,
      });
    }
    return res.ok;
  } catch {
    return false;
  }
}

// ── Rücknahme einer Verwalter-Freigabe (2944c #20) ───────────────────────────
//
// WEG. Dieselbe Zustellung wie die Freigabe: das Verwalter-Gerät hält die
// signierte Rücknahme in seiner Outbox (`guardian-delivery-outbox.ts`, Schlüssel
// `calendar:<spaceId>` — sie ERSETZT eine noch nicht angekommene Freigabe) und
// stellt sie über den Inbox-Relay zu, bis das Kind signiert quittiert.
//
// KEIN SERVER-ENDPUNKT, bewusst. Der Server hält zur Freigabe nichts (1375j:
// kein Verlauf; 368g: keine Verknüpfung Kind <-> Haus), also gibt es dort nichts
// zu löschen — und das Abo-Token ist anonym (1082/155j: nie Token -> Gerät),
// der Server KANN den Feed „dieses Kindes" nicht verweigern, ohne genau diese
// Verknüpfung erst anzulegen. Den Feed schließt das Kind selbst: es meldet sein
// Token ab (`DELETE /spaces/:id/subscribe/:token`), danach antwortet der Feed
// für dieses Token mit 403 und der Live-Ping geht nicht mehr hinaus. Dasselbe
// Muster wie der Kontakt-Entzug (454cx, Aras 454cu: der Server merkt/sperrt
// nichts über Widerrufe).

/**
 * Kind-Seite: eine geprüfte Rücknahme umsetzen — Token beim Server abmelden,
 * Abo-Raum verlassen, Abo und Termine lokal räumen. Die Signatur ist VOR diesem
 * Aufruf geprüft (`handleChildCalendarSubRevoked` in use-child-actions.ts).
 * Kein Verwalter-Hinweis: der Verwalter hat die Rücknahme selbst veranlasst.
 *
 * `true` = das Abo liegt danach nirgends mehr (auch: es lag gar keins da).
 * `false` = der Speicher hat das Räumen nicht angenommen — dann wird nicht
 * quittiert und die Rücknahme kommt erneut (**P16**).
 */
export async function dropRevokedCalendarSubscription(spaceId: string): Promise<boolean> {
  if (!spaceId) return true;
  const sub = loadSubscriptions().find(s => s.spaceId === spaceId);
  if (!sub) return true;
  leaveCalSubRoom(sub.subToken);
  try {
    await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscribe/${encodeURIComponent(sub.subToken)}`, {
      method: "DELETE",
      headers: JSON_HEADERS,
    });
  } catch {
    // Ohne Netz bleibt das Token beim Server liegen, bis die 90-Tage-Räumung es
    // nimmt (nie mehr abgeholt). Lokal ist es weg, also holt es auch niemand ab.
  }
  const ok = saveSubscriptions(loadSubscriptions().filter(s => s.spaceId !== spaceId));
  deleteSubscribedEventsForSpace(spaceId);
  return ok;
}

/**
 * Kind-Seite: die vom Verwalter freigegebenen Abos, wie dieses Gerät sie hält —
 * für die Rückmeldung an die Verwalter (`child-guardian-state.ts`). Nur Haus,
 * Name und Zeitpunkt; nie das Token.
 */
export function guardianApprovedSubscriptions(): Array<{ spaceId: string; spaceName: string; at: string }> {
  return loadSubscriptions()
    .filter(s => s.guardianApproved && s.spaceId)
    .map(s => ({ spaceId: s.spaceId, spaceName: s.spaceName || "", at: s.subscribedAt }));
}

/**
 * Verwalter-Seite: eine Kalender-Freigabe zurücknehmen. Signiert je Kind-Gerät
 * `child_id + 'revoke_calendar_sub' + space_id + timestamp` und reiht die
 * Rücknahme in die Hold-und-Pull-Outbox ein. Ziel sind nur die Geräte, die das
 * Abo selbst gemeldet haben (`childDeviceIds`) — genau die verstehen die
 * Rücknahme (ein Gerät auf älterem Stand meldet keine Abos und bekommt nichts).
 * `true` = für jedes Gerät gehalten.
 */
export async function revokeCalendarSubscriptionForChild(args: {
  identity: UserIdentity;
  childDeviceIds: readonly string[];
  spaceId: string;
  spaceName: string;
}): Promise<boolean> {
  const { identity, childDeviceIds, spaceId, spaceName } = args;
  const ids = [...new Set(childDeviceIds.filter(Boolean))];
  if (!spaceId || !ids.length) return false;
  let all = true;
  let firstTs = "";
  for (const childId of ids) {
    const ts = new Date().toISOString();
    let sig: string;
    try {
      sig = await signData(getSigningKey(identity), calendarRevokeSignedData(childId, spaceId, ts));
    } catch {
      all = false;
      continue;
    }
    const held = sendGuardianDelivery(childId, calendarDeliveryKey(spaceId), {
      type: "child_calendar_sub_revoked",
      parent_id: identity.deviceId,
      child_id: childId,
      space_id: spaceId,
      parent_public_key_jwk: identity.publicKeyJwk,
      signature: sig,
      timestamp: ts,
    });
    if (!held) all = false;
    else noteCalendarRevokeSent(childId, spaceId, ts);
    if (!firstTs) firstTs = ts;
  }
  // Eigener Verlauf (der des Kindes entsteht hinter der geprüften Unterschrift).
  if (firstTs) {
    noteGuardianAction(identity, ids[0], "calendar_sub_approval", "revoke_calendar_sub", {
      detail: spaceName || "",
      signedTimestamp: firstTs,
    });
  }
  return all;
}

/** Eine Zeile „freigegebenes Abo" im Familien-Reiter, über alle Geräte des Kindes. */
export interface GuardianCalendarSubRow {
  spaceId: string;
  spaceName: string;
  /** Die Kind-Geräte, die dieses Abo gemeldet haben — Ziele der Rücknahme. */
  deviceIds: string[];
  /** Eine Rücknahme liegt noch beim Verwalter (nicht quittiert). */
  revokeHeld: boolean;
}

/**
 * Verwalter-Seite: die freigegebenen Abos der Geräte eines Kindes, so wie sie
 * gemeldet sind. Eine quittierte Rücknahme verschwindet sofort, nicht erst mit
 * der nächsten Meldung; eine noch gehaltene bleibt als Zeile mit Warte-Marke.
 */
export function guardianCalendarSubRows(childDeviceIds: readonly string[]): GuardianCalendarSubRow[] {
  const held = new Set(
    loadGuardianDeliveries()
      .filter(i => i.message?.type === "child_calendar_sub_revoked")
      .map(i => `${i.childId}|${i.key}`),
  );
  const rows = new Map<string, GuardianCalendarSubRow>();
  for (const deviceId of new Set(childDeviceIds)) {
    for (const sub of reportedCalendarSubs(deviceId)) {
      const isHeld = held.has(`${deviceId}|${calendarDeliveryKey(sub.spaceId)}`);
      if (!isHeld && revokedSinceReport(deviceId, sub.spaceId)) continue;
      const row = rows.get(sub.spaceId) ?? { spaceId: sub.spaceId, spaceName: sub.spaceName, deviceIds: [], revokeHeld: false };
      row.deviceIds.push(deviceId);
      if (!row.spaceName && sub.spaceName) row.spaceName = sub.spaceName;
      if (isHeld) row.revokeHeld = true;
      rows.set(sub.spaceId, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.spaceName.localeCompare(b.spaceName));
}

// ── Broadcast (Mitglieder-Seite) ─────────────────────────────────────────────

// Zuletzt verwendeter Broadcast-Zeitstempel je Haus (2944c #14, siehe unten).
const lastBroadcastTs = new Map<string, number>();

/**
 * Gründer pusht aktuellen Event-Snapshot eines Raums an den Server.
 * Wird vom SpacesScreen nach Event-Post-Create/Edit/Delete aufgerufen.
 * Server forwarded an alle abonnierten Tokens dieses Raums.
 *
 * Aufgabe 155b: Der Server verlangt jetzt einen Eigentümer-Nachweis — nur der
 * Gründer darf den Feed ersetzen. Wir signieren `calendar-broadcast|<spaceId>|
 * <senderId>|<timestamp>|<events_json>` mit dem Identitäts-Schlüssel (events_json
 * bindet den exakten Snapshot an die Signatur) und legen sender_id, signature,
 * timestamp und public_key_jwk neben den Snapshot. Der Aufrufer ruft diese
 * Funktion nur für Räume auf, deren Gründer die aktuelle Identität ist.
 */
export async function broadcastSpaceCalendar(spaceId: string, events: Array<{
  post_id: string;
  title: string;
  event_date: string;
  event_time?: string | null;
  event_location?: string | null;
  event_end_time?: string | null;
  description?: string | null;
  rrule?: string | null;
  // Aufgabe 1178b: per-Event public-Flag — landet als `is_public` in
  // calendar_feed und steuert die Sichtbarkeit unter aregoland.eu/<slug>.
  // Aufgabe 366f: ALLE Konsumenten dieses Server-Feeds (Public-Render, ICS-/
  // CalDAV-Feed, JSON-Abo) zeigen nur noch is_public = 1. Nicht-öffentliche
  // Termine gehören damit nicht mehr auf den Server — wir senden sie gar nicht
  // erst (siehe Filter unten), statt sie nur beim Lesen auszufiltern.
  public?: boolean;
}>, identity: UserIdentity): Promise<boolean> {
  try {
    // Aufgabe 366f (Grundsatz „Server nur wenn unvermeidbar"): nur die explizit
    // als öffentlich markierten Termine verlassen das Gerät. Members-only-Termine
    // (Titel/Beschreibung/Ort) sieht der Signaling-Server dadurch nie — sie laufen
    // ohnehin nur über den verschlüsselten Hausstand-Abgleich an die Mitglieder.
    const publicEvents = events.filter(e => e.public === true);
    const eventsJson = JSON.stringify(publicEvents);
    // 2944c #14: Der Server nimmt je Haus nur einen jüngeren Schnappschuss als
    // den letzten an (409 sonst) — zwei in derselben Millisekunde zählen hoch.
    const timestamp = Math.max(Date.now(), (lastBroadcastTs.get(spaceId) ?? 0) + 1);
    lastBroadcastTs.set(spaceId, timestamp);
    const canonical = `calendar-broadcast|${spaceId}|${identity.deviceId}|${timestamp}|${eventsJson}`;
    let signature: string;
    try {
      signature = await signData(getSigningKey(identity), canonical);
    } catch {
      return false;
    }
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        events_json: eventsJson,
        sender_id: identity.deviceId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
