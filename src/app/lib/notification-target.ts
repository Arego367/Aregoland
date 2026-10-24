/**
 * Ziel einer Benachrichtigung — wohin der Tap springt.
 *
 * EISERNE REGEL: Das Ziel wird REIN LOKAL aufgelöst — aus dem P2P-Inhalt bzw.
 * dem lokalen Reminder-Speicher. Es reist NIE über den Push und NIE über den
 * Server. Der Push bleibt das inhaltsfreie Wecksignal mit `kind` (siehe
 * push-wakeup.ts, `WakeupKind`); wer eine Meldung POSTET, hängt das Ziel im
 * selben Moment lokal an — Web über `notification.data`, nativ über das
 * Intent-Extra der Hülle.
 *
 * Zwei Präzisionsstufen:
 *  • GROB  — allein aus dem Weck-Typ (`targetForWakeupKind`). Kennt keine ID,
 *    landet auf der richtigen Liste. Das kann jeder Poster ohne lokalen Inhalt.
 *  • GENAU — lokal aufgelöst (`targetForChat`, `targetFromReminderId`). Trifft
 *    den einzelnen Chat/Termin. Setzt voraus, dass der Inhalt schon lokal liegt.
 *
 * Der Transport ist bewusst ein FLACHES JSON-Objekt: es muss unverändert durch
 * `notification.data` (strukturiert geklont), durch ein Android-Intent-Extra
 * (String) und durch `postMessage` passen.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";

/**
 * Wohin der Tap springt. `screen` ist Pflicht (das grobe Ziel), alles andere
 * verfeinert es, wenn es lokal bekannt war.
 */
export type NotificationTarget =
  /**
   * Nachrichten-/Menschen-Liste — ungelesene Chats laufen dort mit Badge auf.
   * 3522cd: a tap on a coarse „Neue Nachricht"/„Neue Datei" carries the wake's
   * blinded chat tags (`cn` the nonce, `ct` the tags, wake-chat-tag.ts) when the
   * shell had them — the page finds the chat they name among its own and opens
   * it at once (wake-target-chat.ts). Content-free like the wake: only this
   * device can tell which chat a tag is.
   */
  | { screen: "messages"; cn?: string; ct?: string[] }
  /** Ein bestimmter Chat (1:1 oder Gruppe). `chatId` ist die lokale Chat-ID. */
  | { screen: "chat"; chatId: string }
  /** Kontakt-Anfragen. 3328k: `requestId` opens that request's answer sheet. */
  | { screen: "contacts"; requestId?: string }
  /**
   * Alltag. `date` (YYYY-MM-DD) springt auf den Tag, `eventId` öffnet zusätzlich
   * das Termin-Detail — beide optional, je nachdem was lokal auflösbar war.
   */
  | { screen: "calendar"; date?: string; eventId?: string }
  /** Familien-/Verwalter-Meldungen. */
  | { screen: "family" }
  /**
   * Haus/Raum. `spaceId` öffnet das Haus, `channelId` zusätzlich den Kanal, in
   * dem das Ereignis entstand — beide optional, je nachdem was der Poster lokal
   * auflösen konnte. Ohne `spaceId` bleibt es bei der Haus-Übersicht.
   */
  | { screen: "spaces"; spaceId?: string; channelId?: string; wishId?: string }
  /**
   * Kreis — dort laufen die Momente auf. 3454: `groupId` opens that group's
   * window, `kids` the children window — set only where this device resolved
   * locally what was new (`kreis-news.ts`); without either it is the list,
   * where every place with news carries its „Neu".
   */
  | { screen: "kreis"; groupId?: string; kids?: true }
  /**
   * Benachrichtigungs-Einstellungen. Ziel der TEST-Benachrichtigung: Der Tap
   * führt dorthin zurück, wo der Test gestartet wurde — so prüft ein Test
   * beides, ob die Meldung ankommt UND ob das Antippen irgendwohin führt.
   */
  | { screen: "notifications" };

/** Event, über das ein empfangenes Ziel in die App läuft. */
export const NOTIFICATION_TARGET_EVENT = "aregoland-notification-target";

/**
 * 2037a/c: probe event — what HAPPENED to one native notification delivery.
 * Content-free: the screen (not which chat), the running number of the tap and
 * the outcome. Only the push probe listens.
 */
export const NOTIFICATION_TAP_PROBE_EVENT = "aregoland-notification-tap";

/**
 * 2037p: the tap has REALLY reached the app — only now may the shell drop its
 * copy. Carries nothing but the running number.
 *
 * A separate event from the probe on purpose, because the two answer different
 * questions and fire at different moments. The probe says "a delivery came in
 * and this is what we did with it"; this one says "it arrived, you can let go".
 * They used to be the same event, and that is exactly what made the shell let
 * go of a tap that was still sitting in a buffer.
 */
export const NOTIFICATION_TAP_SETTLED_EVENT = "aregoland-notification-tap-settled";

/** What became of one delivery. The probe writes its line from this. */
export type NotificationTapOutcome =
  /** handed to a live receiver — the app jumped. */
  | "delivered"
  /** taken, but the receiver is not up yet; waiting in the buffer. */
  | "buffered"
  /** this tap was already settled earlier — dropped. */
  | "duplicate"
  /** this bundle cannot read the target (older web beside a newer shell). */
  | "undecodable";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** `<evId>:<YYYY-MM-DD>:r<i>` — Serien-Termin, das Datum ist das Vorkommen. */
const SERIES_REMINDER_RE = /^(.+):(\d{4}-\d{2}-\d{2}):r\d+$/;
/** `<evId>:r<i>` — Einmal-Termin mit mehreren Erinnerungen. */
const MULTI_REMINDER_RE = /^(.+):r\d+$/;

/**
 * Grobes Ziel allein aus dem Weck-Typ — das, was ein Poster ohne lokalen Inhalt
 * weiß. `sync`, `revoke` (stiller Rückzugs-Weckruf) und Unbekanntes haben kein
 * Ziel (dafür steht auch keine Meldung).
 *
 * Die Typen stammen aus `WakeupKind` (push-wakeup.ts) plus `reminder`, das der
 * Server-Ticker selbst setzt.
 */
export function targetForWakeupKind(kind: string | undefined): NotificationTarget | null {
  switch (kind) {
    // Nachricht und Datei landen beide im Chat — ohne Absender-Auflösung nur
    // auf der Liste. Den genauen Chat reicht die Anreicherung nach.
    case "message":
    case "file":
      return { screen: "messages" };
    case "contact":
      return { screen: "contacts" };
    // Termin, Aufgabe, Liste und Erinnerung leben alle im Alltag.
    case "calendar":
    case "task":
    case "list":
    case "reminder":
      return { screen: "calendar" };
    // 'family' (kanonisch) und 'guardian' (Legacy) führen beide in die Familie.
    case "family":
    case "guardian":
      return { screen: "family" };
    // Moment → Kreis, Haus-Neuigkeit → Haus-Übersicht. Welches Haus bzw. welcher
    // Kanal es war, weiß der inhaltsfreie Weckruf nicht — das verfeinert die
    // Anreicherung, sobald der Inhalt lokal liegt (targetForSpace).
    case "moment":
      return { screen: "kreis" };
    case "space":
      return { screen: "spaces" };
    // Selbst-Test der Benachrichtigungen: kein echter Weck-Typ (der Test läuft
    // mit dem gezogenen Typ + der Markierung `test`), aber sein Ziel gehört in
    // dieselbe Tabelle — sonst liefe das Doppel Web/Hülle hier auseinander. Er
    // führt zurück auf die Seite, von der er gestartet wurde.
    case "test":
      return { screen: "notifications" };
    default:
      return null;
  }
}

/**
 * Genaues Ziel für ein lokal aufgelöstes Haus — mit Kanal, wenn bekannt.
 * Ohne Haus-Kennung bleibt es die Haus-Übersicht: lieber die richtige Ecke als
 * die Startseite.
 */
export function targetForSpace(spaceId?: string, channelId?: string): NotificationTarget {
  return {
    screen: "spaces",
    ...(spaceId ? { spaceId } : {}),
    ...(spaceId && channelId ? { channelId } : {}),
  };
}

/** 2702: a wish in a house's Wünsche tab — the answer notice opens it. */
export function targetForWish(spaceId: string, wishId: string): NotificationTarget {
  return { screen: "spaces", spaceId, wishId };
}

/** 3454: exact target for a place in the Kreis — a group, or the children window. */
export function targetForKreis(place: { groupId: string } | { kids: true }): NotificationTarget {
  if ("kids" in place) return { screen: "kreis", kids: true };
  return place.groupId ? { screen: "kreis", groupId: place.groupId } : { screen: "kreis" };
}

/** Genaues Ziel für einen lokal aufgelösten Chat. */
export function targetForChat(chatId: string): NotificationTarget {
  return chatId ? { screen: "chat", chatId } : { screen: "messages" };
}

/**
 * Genaues Ziel aus einer lokalen Reminder-ID (`aregoland_reminders`).
 *
 * Die ID trägt den Typ als Präfix und — je nach Schema — das Datum des
 * Vorkommens; beides ist rein lokal vergeben (reminder-scheduler.ts) und sagt
 * uns, wohin der Tap gehört. Alles Unbekannte fällt auf „Alltag" zurück, nie
 * auf gar kein Ziel: der Nutzer soll immer wenigstens in der richtigen Ecke
 * landen.
 */
export function targetFromReminderId(reminderId: string): NotificationTarget {
  const id = typeof reminderId === "string" ? reminderId : "";
  if (!id) return { screen: "calendar" };

  // Präfix-Typen zuerst — ihre IDs enden teils ebenfalls auf `:r<i>` und würden
  // sonst fälschlich als Termin-ID gelesen (z.B. wäre `birthday:<id>:<jahr>:r0`
  // sonst ein Termin namens `birthday:<id>:<jahr>`, den es nie gab).
  for (const prefix of ["slot:", "cancel:", "birthday:", "block:", "task-rem:", "task:"]) {
    if (id.startsWith(prefix)) {
      // Diese Schemata haben keinen eigenen Detail-Screen — sie führen auf den
      // Tag im Alltag. Wo das Datum steht, ist je Typ verschieden (`task:` hat
      // es am Ende, `block:` vor dem `:r<i>`-Index, `slot:` gar nicht), darum
      // von hinten das erste Segment nehmen, das wie ein Tag aussieht. Von
      // hinten, damit eine Kennung, die selbst wie ein Datum aussieht, nicht
      // den echten Tag verdrängt.
      const day = [...id.split(":")].reverse().find((seg) => DATE_RE.test(seg));
      return day ? { screen: "calendar", date: day } : { screen: "calendar" };
    }
  }

  const series = SERIES_REMINDER_RE.exec(id);
  if (series) return { screen: "calendar", eventId: series[1], date: series[2] };

  const multi = MULTI_REMINDER_RE.exec(id);
  if (multi) return { screen: "calendar", eventId: multi[1] };

  // Einmal-Termin mit genau einer Erinnerung — die ID ist die blanke Event-ID.
  return { screen: "calendar", eventId: id };
}

/**
 * Prüft eine von außen kommende Struktur und gibt ein sauberes Ziel zurück.
 * Alles, was nicht passt, wird verworfen (`null`) — die Empfangsseite darf sich
 * nie auf ungeprüfte Felder verlassen, egal ob sie aus `notification.data`, aus
 * einem Intent-Extra oder aus einem `postMessage` kommen.
 */
export function decodeNotificationTarget(raw: unknown): NotificationTarget | null {
  let obj: unknown = raw;
  // Der Android-Intent-Weg trägt das Ziel als JSON-String (Extras sind flach).
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const t = obj as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

  switch (t.screen) {
    case "messages": {
      // 3522cd: the wake's chat tags, base64url only (the shell copies them from the wake).
      const cn = str(t.cn);
      const tags = (str(t.ct) ?? "").split(".").filter((x) => /^[A-Za-z0-9_-]{8,64}$/.test(x));
      if (cn && /^[A-Za-z0-9_-]{8,64}$/.test(cn) && tags.length > 0 && tags.length <= 4) return { screen: "messages", cn, ct: tags };
      return { screen: "messages" };
    }
    case "chat": {
      const chatId = str(t.chatId);
      // Ohne ID ist „chat" wertlos — dann lieber die Liste als gar nichts.
      return chatId ? { screen: "chat", chatId } : { screen: "messages" };
    }
    case "contacts": {
      const requestId = str(t.requestId);
      return requestId ? { screen: "contacts", requestId } : { screen: "contacts" };
    }
    case "calendar": {
      const date = str(t.date);
      return {
        screen: "calendar",
        ...(date && DATE_RE.test(date) ? { date } : {}),
        ...(str(t.eventId) ? { eventId: str(t.eventId)! } : {}),
      };
    }
    case "family":
      return { screen: "family" };
    case "spaces": {
      const spaceId = str(t.spaceId);
      const channelId = str(t.channelId);
      const wishId = str(t.wishId);
      // Ein Kanal ohne sein Haus ist nicht ansteuerbar — dann nur die Übersicht.
      // 2702: ebenso ein Wunsch; neben einem Kanal zählt der Kanal.
      return {
        screen: "spaces",
        ...(spaceId ? { spaceId } : {}),
        ...(spaceId && channelId ? { channelId } : {}),
        ...(spaceId && !channelId && wishId ? { wishId } : {}),
      };
    }
    case "kreis": {
      const groupId = str(t.groupId);
      if (groupId) return { screen: "kreis", groupId };
      return t.kids === true ? { screen: "kreis", kids: true } : { screen: "kreis" };
    }
    case "notifications":
      return { screen: "notifications" };
    default:
      return null;
  }
}

/** Serialisiert ein Ziel für Transportwege, die nur Strings tragen (Intent-Extra). */
export function encodeNotificationTarget(target: NotificationTarget): string {
  return JSON.stringify(target);
}

// ── Empfangsseite ───────────────────────────────────────────────────────────
//
// Ein Ziel kann eintreffen, BEVOR die App ihre Empfangsseite registriert hat —
// genau der Fall „App war ganz zu": die Hülle reicht das Intent-Extra durch,
// während die WebView noch hochkommt. Darum wird bis zur Bereitschaft gepuffert
// statt gefeuert; sonst liefe der Tap ins Leere und der Nutzer stünde wieder
// auf dem zuletzt gesehenen Bildschirm.
//
// Damit das trägt, MUSS `initNotificationTargetInbox` beim Boot laufen (main.tsx,
// vor dem ersten Render) und nicht aus einem React-Effekt: Puffern kann nur, wer
// schon zuhört. Hinge die Inbox an einem Effekt, wäre ein Ziel aus dem Kaltstart
// weg, bevor der erste Mithörer steht — und der Puffer hier bliebe wirkungslos.

let pendingTarget: NotificationTarget | null = null;
let inboxReady = false;
/**
 * 2037p: the running number of the tap that `pendingTarget` belongs to, if it
 * came from the native shell. It travels WITH the buffered target and is
 * settled only when that target really reaches a receiver — see
 * [[settleNativeTap]].
 */
let pendingNativeTid: number | null = null;

/**
 * Das gepufferte Ziel ANSEHEN, ohne es zu verbrauchen.
 *
 * Dafür da, dass die App ihren ERSTEN Bildschirm schon richtig wählen kann:
 * Ohne das startet sie immer auf der Startseite und springt erst nach dem
 * ersten Malen weiter — der Nutzer sieht dann die Startseite aufblitzen,
 * obwohl er auf eine Meldung getippt hat. Der reguläre Weg (Handler) bleibt
 * unverändert; er verfeinert das Ziel danach (öffnet z.B. den genauen Chat).
 */
export function peekPendingNotificationTarget(): NotificationTarget | null {
  return pendingTarget;
}

// ── Angetippte Meldung ≠ zweiter Hinweis in der App ─────────────────────────
//
// Wer eine Meldung auf dem Handy angetippt hat, WEISS von ihr — ein Hinweis-
// Törtchen für dieselbe Nachricht ist dann nur Lärm (Aras: „das ist wieder
// unnötig, weil ich die Benachrichtigung auf handy bekommen habe"). Beim
// Kaltstart trifft die Nachricht selbst aber erst Sekunden nach dem Tap ein
// (Leitung neu aufbauen, Warteschlange leeren) — darum bleibt der Tap eine
// Weile vorgemerkt und die erste dazu passende Nachricht löst ihn ein.
//
// Bewusst EINMALIG: Die eingelöste Vormerkung ist weg. Eine zweite, wirklich
// neue Nachricht meldet sich wieder normal.

/** So lange bleibt ein Melde-Tap vorgemerkt. Deckt Kaltstart + Leitungsaufbau. */
const NOTIFICATION_TAP_TTL_MS = 30_000;

/**
 * 3495be: a COARSE tap („Neue Nachricht", no chat) waits longer. Tapped with
 * the app swiped away, the message is not on the device yet: the app starts
 * cold, rebuilds the line, and the sender's app is woken to send again — on
 * the Galaxy that took longer than 30 s, and the tap landed on the Menschen
 * list for good instead of in B's chat. Safe to wait: the receiving side
 * redeems it only while the person still stands where the tap put them
 * (Menschen or the start page) and has not navigated on.
 */
const COARSE_TAP_TTL_MS = 180_000;

/** 3495bs: where a coarse tap was resolved to (the probe listens, see diagnostics.ts). */
export const NOTIFICATION_TARGET_RESOLVED_EVENT = "aregoland-notification-target-resolved";

/** Diagnose line of a redeemed or lapsed tap (the probe listens, see diagnostics.ts). */
export const NOTIFICATION_TAP_CLAIM_EVENT = "aregoland-notification-tap-claim";

/**
 * 3522bc: the whole life of a tap reservation in the probe, not only its
 * redeeming — reserved, dropped (and why), and a file head that came while a
 * tap waited but could not redeem it (and why). P98 on the Galaxy could not
 * tell „never reserved" from „reserved and the head came too late".
 */
type ClaimOutcome = "claimed" | "expired" | "other-chat" | "noted" | `dropped:${string}` | `not-here:${string}`;

function probeClaim(outcome: ClaimOutcome, ageMs: number, coarse: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATION_TAP_CLAIM_EVENT, {
      detail: { outcome, ageS: Math.round(ageMs / 1000), coarse },
    }));
  } catch { /* Diagnose ist Beiwerk */ }
}

let openTap: { at: number; chatId: string | null } | null = null;

/**
 * 3454: a tapped „Neues im Kreis" that could not say where. On a cold start
 * the content arrives seconds after the tap; the first place in the Kreis that
 * gets news within {@link NOTIFICATION_TAP_TTL_MS} is where the tap meant.
 */
let openCircleTap: number | null = null;

/**
 * Merkt einen ANGETIPPTEN Melde-Tap vor.
 *
 * Bewusst NICHT in `deliverNotificationTarget`: Dort laufen auch die
 * In-App-Wege durch (der Klick auf ein Hinweis-Törtchen nutzt denselben
 * Verteiler, und ein gepuffertes Ziel wird beim Nachreichen ein zweites Mal
 * hindurchgeschickt). Vorgemerkt gehört nur, was der Nutzer wirklich auf dem
 * HANDY angetippt hat — sonst würde ein Törtchen-Klick eine später eintreffende,
 * ganz andere Nachricht stumm schalten, und ein Abräumen (`dropNotificationTap`)
 * käme durch die Nachreichung sofort wieder zurück. Aufrufer sind darum genau
 * die drei Melde-Eingänge plus `postAppNotification`.
 */
export function noteNotificationTap(target: NotificationTarget | null): void {
  if (!target) return;
  openCircleTap = target.screen === "kreis" && !target.groupId && !target.kids ? Date.now() : null;
  if (target.screen === "chat") openTap = { at: Date.now(), chatId: target.chatId };
  // Grobes Ziel: der Tap galt EINER Nachricht, welcher weiß nur das Gerät —
  // die erste, die eintrifft, löst ihn ein.
  else if (target.screen === "messages") openTap = { at: Date.now(), chatId: null };
  // Jedes andere Ziel ist eine NEUE Absicht (Termin, Haus, Kreis …) und räumt
  // eine noch offene Nachrichten-Vormerkung ab. Sonst bliebe sie stehen und
  // verschluckte die Ansage der Nachricht, die danach eintrifft.
  else openTap = null;
  if (openTap) probeClaim("noted", 0, openTap.chatId === null);
}

/** 3522bc: a file head arrived while a tap waited, but could not redeem it — said in the probe. */
export function noteTapNotRedeemed(reason: string): void {
  if (!openTap) return;
  probeClaim(`not-here:${reason}`, Date.now() - openTap.at, openTap.chatId === null);
}

/**
 * Löst eine eintreffende Nachricht den vorgemerkten Melde-Tap ein?
 *
 * `true` heißt: Der Nutzer hat genau diese Meldung schon auf dem Handy gesehen
 * und angetippt. Der Aufrufer meldet sie dann NICHT noch einmal (kein Törtchen,
 * keine System-Meldung) und öffnet stattdessen den Chat — das war ja die
 * Absicht des Taps. Verbraucht die Vormerkung.
 */
export function claimNotificationTapFor(chatId: string): boolean {
  if (!openTap) return false;
  const coarse = openTap.chatId === null;
  const age = Date.now() - openTap.at;
  if (age > (coarse ? COARSE_TAP_TTL_MS : NOTIFICATION_TAP_TTL_MS)) {
    openTap = null;
    probeClaim("expired", age, coarse);
    return false;
  }
  if (openTap.chatId !== null && openTap.chatId !== chatId) { probeClaim("other-chat", age, coarse); return false; }
  openTap = null;
  probeClaim("claimed", age, coarse);
  return true;
}

/** Vormerkung fallen lassen — z.B. wenn der Nutzer selbst weiternavigiert. */
export function dropNotificationTap(reason = "navigated"): void {
  if (openTap) probeClaim(`dropped:${reason}`, Date.now() - openTap.at, openTap.chatId === null);
  openTap = null;
  openCircleTap = null;
}

/**
 * 3454: does news arriving in the Kreis now redeem a tapped coarse „Neues im
 * Kreis"? `true` once, within the window — the caller then opens that place.
 */
export function claimCircleTap(now = Date.now()): boolean {
  if (openCircleTap === null) return false;
  const fresh = now - openCircleTap <= NOTIFICATION_TAP_TTL_MS;
  openCircleTap = null;
  return fresh;
}

/**
 * Hand a received target to the app. Before the receiver is up it is buffered
 * (only the newest — whoever taps twice means the second target).
 *
 * @param nativeTid running number of the native tap this target belongs to, or
 *   null for the in-app ways (a tapped toast). It is settled — written down as
 *   handled and acknowledged to the shell — only in the branch that really
 *   dispatches. **That is the whole point (2037p):** settling on RECEIPT told
 *   the shell to drop its copy while the target was still sitting in
 *   `pendingTarget`, a plain module variable. Tear the WebView down in that
 *   window and the tap was gone from both sides at once — and the shell's
 *   buffer, which exists for exactly that case, had already been given away.
 * @returns what became of it, so the caller can report it truthfully.
 */
export function deliverNotificationTarget(
  target: NotificationTarget | null,
  nativeTid: number | null = null,
): NotificationTapOutcome | "none" {
  if (!target) return "none";
  if (!inboxReady) {
    pendingTarget = target;
    pendingNativeTid = nativeTid;
    return "buffered";
  }
  try {
    window.dispatchEvent(new CustomEvent<NotificationTarget>(NOTIFICATION_TARGET_EVENT, { detail: target }));
  } catch {
    /* kein window (SSR/Worker) — nichts angekommen, also auch nichts quittieren */
    return "buffered";
  }
  // The listeners ran synchronously inside dispatchEvent, so by here the app
  // really has it. Only now.
  settleNativeTap(nativeTid);
  return "delivered";
}

/**
 * 2037p: write the tap down as handled and tell the shell it may let go.
 *
 * Both halves belong to the same moment and neither may run earlier: the
 * written number suppresses every later replay of this tap, so writing it
 * before the target arrived closed the shell's net from the inside even on a
 * shell that never heard of the acknowledgement.
 */
function settleNativeTap(tid: number | null): void {
  if (tid === null) return;
  writeLastNativeTid(tid);
  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATION_TAP_SETTLED_EVENT, { detail: { tid } }));
  } catch {
    /* no window — the shell keeps its copy until the TTL, which is the net */
  }
}

/**
 * Meldet die App-Empfangsseite bereit und hängt ihren Handler an. Ein während
 * des Starts gepuffertes Ziel wird sofort nachgereicht.
 */
export function onNotificationTarget(handler: (target: NotificationTarget) => void): () => void {
  const listener = (ev: Event) => {
    const target = (ev as CustomEvent<NotificationTarget>).detail;
    if (target) handler(target);
  };
  window.addEventListener(NOTIFICATION_TARGET_EVENT, listener);
  inboxReady = true;
  if (pendingTarget) {
    const queued = pendingTarget;
    const queuedTid = pendingNativeTid;
    pendingTarget = null;
    pendingNativeTid = null;
    // Erst nach dem Mount ausliefern — der Handler navigiert, und React mag
    // kein setState mitten im Effekt-Aufbau. Bewusst über `deliver…` statt
    // direkt an den Handler: meldet der sich bis dahin wieder ab, fällt das
    // Ziel zurück in den Puffer, statt an einen toten Handler zu laufen.
    setTimeout(() => deliverNotificationTarget(queued, queuedTid), 0);
  }
  return () => {
    window.removeEventListener(NOTIFICATION_TARGET_EVENT, listener);
    inboxReady = false;
  };
}

/**
 * Adress-FRAGMENT, über das der Web-Kaltstart sein Ziel mitbringt: `#nt=<json>`.
 *
 * Bewusst ein Fragment und KEIN `?`-Parameter: Ein Fragment verlässt den
 * Browser nie — es steht in keinem HTTP-Request. Ein Query-Parameter dagegen
 * liefe beim Öffnen des Fensters als Adresse zum Server mit und würde ihm
 * verraten, mit wem der Nutzer gerade schreibt. Genau das darf nicht passieren
 * (eiserne Regel), auch nicht „nur im Zugriffs-Protokoll".
 */
export const NOTIFICATION_TARGET_FRAGMENT = "nt";

/**
 * Kaltstart im Browser/PWA: `clients.openWindow()` kann keinen Payload
 * mitgeben, darum hängt der Service Worker das Ziel ans Fragment. Einmal lesen
 * und sofort wieder streichen — wie `?qr=`/`?invite=`, damit ein Reload nicht
 * erneut dorthin springt.
 */
function readTargetFromUrl(): NotificationTarget | null {
  try {
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return null;
    const params = new URLSearchParams(hash);
    const raw = params.get(NOTIFICATION_TARGET_FRAGMENT);
    if (!raw) return null;
    params.delete(NOTIFICATION_TARGET_FRAGMENT);
    const rest = params.toString();
    const url = new URL(window.location.href);
    window.history.replaceState({}, "", url.pathname + url.search + (rest ? `#${rest}` : ""));
    return decodeNotificationTarget(raw);
  } catch {
    return null;
  }
}

/**
 * Zuletzt von der Hülle zugestellte Tap-Nummer. Nur eine Zahl — kein Inhalt,
 * kein Ziel; sie sagt „diesen Tap habe ich schon behandelt".
 */
const LAST_NATIVE_TID_KEY = localKey("aregoland_last_notification_tid", {
  stays: "device",
  why: "Nummer des letzten Benachrichtigungs-Tipps dieser nativen Hülle.",
});

function readLastNativeTid(): number | null {
  try {
    const raw = localStorage.getItem(LAST_NATIVE_TID_KEY);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null; // kein Speicher → schlimmstenfalls ein Sprung zu viel
  }
}

function writeLastNativeTid(tid: number): void {
  writeLocal(LAST_NATIVE_TID_KEY, String(tid));
}

/**
 * Hängt die drei Eingänge an, über die ein Ziel hereinkommt, und normalisiert
 * sie auf dasselbe Format:
 *  • native Hülle — Tap auf die Android-Meldung, Ziel als Intent-Extra;
 *  • Service Worker — Tap im Browser/PWA bei laufendem Fenster (`postMessage`);
 *  • URL — Web-Kaltstart, wo `openWindow` nur die Adresse tragen kann.
 *
 * Alle drei laufen über `deliverNotificationTarget`, das bis zur Bereitschaft
 * der App puffert.
 */
export function initNotificationTargetInbox(): () => void {
  // Die Hülle stellt dasselbe Ziel bewusst mehrfach zu (live beim Tap UND bei
  // jedem „Frontend ist bereit"), weil sie nicht sicher wissen kann, ob die
  // WebView beim Tap noch lebte. `tid` ist die laufende Nummer dieses Taps —
  // damit verwerfen wir das Doppel. Ohne das spränge die App nach jedem
  // Sichtbarwerden erneut zum selben Chat, den der Nutzer längst gelesen hat.
  //
  // Bewusst dauerhaft gemerkt und nicht nur hier im Speicher: Der native Puffer
  // hält das Ziel bis zu zwei Minuten, und verwirft Android in der Zeit die
  // WebView, liefe eine reine Variable mit ihr weg — die frisch geladene Seite
  // spränge dann ein zweites Mal. Die Nummer ist prozessübergreifend eindeutig
  // (die Hülle sät sie aus der Uhrzeit), darum ist ein Vergleich über
  // App-Starts hinweg gefahrlos.
  const onNativeClick = (ev: Event) => {
    const detail = (ev as CustomEvent<{ target?: unknown; tid?: unknown; replayed?: unknown }>).detail;
    const target = decodeNotificationTarget(detail?.target);
    const tid = typeof detail?.tid === "number" ? detail.tid : null;
    // Settled = this tap has already reached the app once. Nothing else counts
    // as a duplicate: a repeat that arrives while the first one is still
    // waiting in the buffer is the shell's net doing its job, and dropping it
    // would be the very hole this closes (2037p).
    const settled = tid !== null && tid === readLastNativeTid();

    let outcome: NotificationTapOutcome;
    if (settled) {
      outcome = "duplicate";
    } else if (!target) {
      // This bundle cannot read the target — an older web bundle beside a newer
      // shell (P18). We take nothing, so we say nothing: no written number, no
      // acknowledgement. The shell keeps its copy until its TTL, which is the
      // only honest answer for something we threw away (P16).
      outcome = "undecodable";
    } else {
      noteNotificationTap(target);
      const result = deliverNotificationTarget(target, tid);
      outcome = result === "none" ? "undecodable" : result;
    }

    // 2037a/c: what HAPPENED to this delivery, as an event of its own. The push
    // probe writes its line from it: it used to write one per raw window event
    // and carried nothing but the target, so in Support #129 it stood 38 times
    // for two real taps and nobody could tell from the dump whether the app
    // jumped 38 times or once. Fired AFTER the attempt, so it reports what
    // really became of it and not what we hoped.
    //
    // An event and not a direct call, because this module also runs inside the
    // service worker (`sw.ts`): importing the native bridge or the diagnostics
    // would pull both into that bundle and lay down a module cycle on top. Same
    // pattern as `noteBridgeStep`.
    try {
      window.dispatchEvent(new CustomEvent(NOTIFICATION_TAP_PROBE_EVENT, {
        detail: {
          screen: target?.screen ?? null,
          tid,
          outcome,
          replayed: typeof detail?.replayed === "boolean" ? detail.replayed : null,
        },
      }));
    } catch { /* Diagnose ist Beiwerk */ }
  };
  window.addEventListener("aregolandnative:notification-clicked", onNativeClick);

  const onSwMessage = (ev: MessageEvent) => {
    const data = ev.data;
    if (!data || typeof data !== "object" || data.type !== "notification-click") return;
    const payload = (data as { payload?: { target?: unknown } }).payload;
    const target = decodeNotificationTarget(payload?.target);
    noteNotificationTap(target);
    deliverNotificationTarget(target);
  };
  const swContainer = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
  swContainer?.addEventListener("message", onSwMessage);

  // Kaltstart-Ziel aus der Adresse holen. Läuft vor der App-Empfangsseite →
  // landet im Puffer und wird nachgereicht, sobald sie steht.
  const fromUrl = readTargetFromUrl();
  noteNotificationTap(fromUrl);
  deliverNotificationTarget(fromUrl);

  return () => {
    window.removeEventListener("aregolandnative:notification-clicked", onNativeClick);
    swContainer?.removeEventListener("message", onSwMessage);
  };
}
