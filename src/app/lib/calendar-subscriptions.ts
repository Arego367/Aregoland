/**
 * Community-Kalender — Privacy-Preserving Subscriptions (Aufgabe 1082)
 *
 * Eltern/Mitglieder können Kalender-Feeds öffentlicher Räume abonnieren —
 * ohne Mitgliedschaft im Raum, ohne Identitäts-Auflösung server-seitig.
 *
 * Server kennt nur Token → space_id, nie Token → aregoland_id.
 * Abos sind read-only — Subscriber kann nichts in den Layer schreiben.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import { notifyGuardiansOfChildCalendarSubscription, type ChildCalendarSubscriptionAction } from "@/app/lib/parent-inbox";
import { joinCalSubRoom } from "@/app/lib/calendar-subscription-socket";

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
 * öffentlichen. Der harte Block hier ist damit die finale Lösung.
 */
export function isChildCalendarSubscribeBlocked(): boolean {
  return isChildAccount() && loadFskLevel() < 12;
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

export const SUBSCRIPTIONS_KEY = "aregoland_calendar_subscriptions";
export const SUBSCRIBED_EVENTS_KEY = "aregoland_calendar_subscribed_events";
export const SUBSCRIPTIONS_CHANGED_EVENT = "aregoland:calendar-subscriptions-changed";

export interface CalendarSubscription {
  spaceId: string;
  spaceName: string;
  spaceColor: string;
  subToken: string;
  subscribedAt: string;
  lastSyncedAt: string | null;
  visible: boolean;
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

export function saveSubscriptions(subs: CalendarSubscription[]): void {
  localStorage.setItem(SUBSCRIPTIONS_KEY, JSON.stringify(subs));
  notifySubscriptionsChanged();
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
  localStorage.setItem(SUBSCRIBED_EVENTS_KEY, JSON.stringify(all));
  notifySubscriptionsChanged();
}

export function deleteSubscribedEventsForSpace(spaceId: string): void {
  const all = loadSubscribedEvents();
  if (all[spaceId]) {
    delete all[spaceId];
    localStorage.setItem(SUBSCRIBED_EVENTS_KEY, JSON.stringify(all));
    notifySubscriptionsChanged();
  }
}

// ── API ──────────────────────────────────────────────────────────────────────

/** Abonniert einen öffentlichen Raum-Kalender. Server vergibt opaken Token. */
export async function subscribeToSpaceCalendar(space: { id: string; name: string; color?: string }): Promise<CalendarSubscription | null> {
  // Aufgabe 154k: Kind-Konten unter FSK 12 dürfen keine eigenen Kalender-Abos
  // anlegen — die Eltern-Freigabe (visibleSpaceIds, 5.30) würde sonst über den
  // anonymen Abo-Pfad umgangen. Ab FSK 12 darf das Kind selbst abonnieren.
  // Defensiver Riegel zusätzlich zum FSK-abhängig versteckten UI-Button.
  if (isChildCalendarSubscribeBlocked()) return null;
  try {
    // Vorhandenes Abo desselben Raums merken — beim Re-Subscribe (z.B. nach
    // Cache-Verlust) muss dessen ALTER Token serverseitig gelöscht werden,
    // sonst bleibt pro Mal eine verwaiste Zeile in calendar_subscriptions liegen.
    const previous = loadSubscriptions().find(s => s.spaceId === space.id) ?? null;
    const res = await fetch(`${BASE}/spaces/${encodeURIComponent(space.id)}/subscribe`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: "{}",
    });
    if (!res.ok) return null;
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
    };
    const subs = loadSubscriptions().filter(s => s.spaceId !== space.id);
    subs.push(sub);
    saveSubscriptions(subs);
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
    // 154l: FSK-12-Kind — Verwalter über das neue Abo informieren (rein
    // informativ; FSK 16+ bleibt still).
    notifyGuardiansIfFsk12("subscribed", space.id, space.name);
    return sub;
  } catch {
    return null;
  }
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
  try {
    const url = `${BASE}/spaces/${encodeURIComponent(sub.spaceId)}/calendar-feed?token=${encodeURIComponent(sub.subToken)}`;
    const res = await fetch(url);
    if (res.status === 403 || res.status === 404) {
      // Token ungültig → Abo lokal entfernen, sonst bleibt es als Geist-Eintrag
      saveSubscriptions(loadSubscriptions().filter(s => s.spaceId !== sub.spaceId));
      deleteSubscribedEventsForSpace(sub.spaceId);
      return null;
    }
    if (!res.ok) return null;
    const data = await res.json();
    const events: SubscribedEvent[] = Array.isArray(data?.events) ? data.events : [];
    saveSubscribedEventsForSpace(sub.spaceId, events);
    // lastSyncedAt aktualisieren
    const subs = loadSubscriptions().map(s => s.spaceId === sub.spaceId ? { ...s, lastSyncedAt: new Date().toISOString() } : s);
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
  if (subs.length === 0) return;
  await Promise.all(subs.map(async (s) => {
    try {
      await fetch(`${BASE}/spaces/${encodeURIComponent(s.spaceId)}/subscribe/${encodeURIComponent(s.subToken)}`, {
        method: "DELETE",
        headers: JSON_HEADERS,
      });
    } catch { /* ignore — lokale Bereinigung reicht */ }
  }));
  localStorage.setItem(SUBSCRIPTIONS_KEY, JSON.stringify([]));
  localStorage.setItem(SUBSCRIBED_EVENTS_KEY, JSON.stringify({}));
  notifySubscriptionsChanged();
}

// ── Broadcast (Mitglieder-Seite) ─────────────────────────────────────────────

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
  // Andere Konsumenten (CalDAV-Token-Subscribers, Alltag-Layer) ignorieren
  // den Flag und sehen weiterhin alle Events.
  public?: boolean;
}>, identity: UserIdentity): Promise<boolean> {
  try {
    const eventsJson = JSON.stringify(events);
    const timestamp = Date.now();
    const canonical = `calendar-broadcast|${spaceId}|${identity.aregolandId}|${timestamp}|${eventsJson}`;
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
        sender_id: identity.aregolandId,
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
