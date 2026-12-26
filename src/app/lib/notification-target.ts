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
 *
 * 4454ay: the page side — reading a target from outside, the exact targets,
 * the tap reservation, the inbox — lives in `notification-tap.ts` over the
 * core (card 0 part `delivery`). What stays HERE is what the service worker
 * imports (it has no core): the coarse target per wake kind, the target of a
 * reminder id, the transport form and the names. Their move is 4454bd.
 */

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
   * device can tell which chat a tag is. 7100: `at` — when an untagged coarse
   * notice was posted (ms, this device's clock); only what came with it is meant.
   */
  | { screen: "messages"; cn?: string; ct?: string[]; at?: number }
  /** Ein bestimmter Chat (1:1 oder Gruppe). `chatId` ist die lokale Chat-ID. */
  | { screen: "chat"; chatId: string }
  /** Kontakt-Anfragen. 3328k: `requestId` opens that request's answer sheet. */
  | { screen: "contacts"; requestId?: string }
  /**
   * Alltag. `date` (YYYY-MM-DD) springt auf den Tag, `eventId` öffnet zusätzlich
   * das Termin-Detail — beide optional, je nachdem was lokal auflösbar war.
   */
  | {
      screen: "calendar";
      date?: string;
      eventId?: string;
      /** 6176 (Regel 201): a task reminder opens that task. */
      taskId?: string;
      /** 6176: a birthday reminder opens that birthday (the contact, or the own list). */
      birthdayId?: string;
      /** 6176: a time block reminder opens the time blocks with it. */
      blockId?: string;
      /** 6176: a lesson's cancel/substitution opens its house's timetable. */
      lessonId?: string;
    }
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
  | { screen: "kreis"; groupId?: string; kids?: true; /** 7100: when a coarse notice was posted. */ at?: number }
  /**
   * Benachrichtigungs-Einstellungen. Ziel der TEST-Benachrichtigung: Der Tap
   * führt dorthin zurück, wo der Test gestartet wurde — so prüft ein Test
   * beides, ob die Meldung ankommt UND ob das Antippen irgendwohin führt.
   */
  | { screen: "notifications" }
  /**
   * 5561: a Nest's „Braucht deine Aufmerksamkeit" — that Nest's page in the
   * Wolke, scrolled to the box. `nestId` is the Nest's key in the hidden set
   * (its device id, or `url:<address>`, nest-attention-sync.ts); without it the Wolke.
   */
  | { screen: "nest"; nestId?: string }
  /** 6878: the own cloud, at the folder that holds the file an answer is about; without it the Wolke. */
  | { screen: "cloud"; folderId?: string };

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
/** 6176: `task:<task>:<day>` and `task-rem:<task>:<day>` with an optional `:r<i>`/`:due`. */
const TASK_REMINDER_RE = /^task(?:-rem)?:(.+):(\d{4}-\d{2}-\d{2})(?::(?:r\d+|due))?$/;
/** 6176: `birthday:<id>:<year>:r<i>`. */
const BIRTHDAY_REMINDER_RE = /^birthday:(.+):\d+:r\d+$/;
/** 6176: `block:<block>:<day>:r<i>`. */
const BLOCK_REMINDER_RE = /^block:(.+):(\d{4}-\d{2}-\d{2}):r\d+$/;

/**
 * 7100: the target of a wake-up's coarse notice: the screen of its kind, for a
 * message/file the wake's chat tags as they came, else the time it was posted —
 * so the tap never takes an older unread chat (or older Kreis news) for the
 * reported one. The Android shell builds the same (`WakeupNotifier.taggedTarget`).
 */
export function coarseWakeTarget(kind: string | undefined, cn: string | undefined, ct: string | undefined, at = Date.now()): NotificationTarget | null {
  const target = targetForWakeupKind(kind);
  if (target?.screen === "messages") {
    const tags = (ct ?? "").split(".").filter(Boolean);
    return cn && tags.length ? { ...target, cn, ct: tags } : { ...target, at };
  }
  return target?.screen === "kreis" ? { ...target, at } : target;
}

/** So long before its notice the content may have arrived (`NOTICE_LEAD_MS` in the core's `tap.rs`). */
export const NOTICE_LEAD_MS = 15_000;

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
    // 5562: the Nest's „Braucht deine Aufmerksamkeit" — which Nest, the
    // content-free wake does not know: the Wolke; the page's own notice names it.
    case "nest":
      return { screen: "nest" };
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
  // 6176 (Regel 201): the tap opens exactly what the reminder is about. The ids
  // are the core's (`core/src/cards/day/reminders.rs`): `task:<task>:<day>`,
  // `task-rem:<task>:<day>[:r<i>|:due]`, `birthday:<id>:<year>:r<i>`,
  // `block:<block>:<day>:r<i>`, `cancel:<lesson>`. Matched from the end, so an
  // id that itself carries a colon stays whole.
  const task = TASK_REMINDER_RE.exec(id);
  if (task) return { screen: "calendar", date: task[2], taskId: task[1] };
  const birthday = BIRTHDAY_REMINDER_RE.exec(id);
  if (birthday) return { screen: "calendar", birthdayId: birthday[1] };
  const block = BLOCK_REMINDER_RE.exec(id);
  if (block) return { screen: "calendar", date: block[2], blockId: block[1] };
  if (id.startsWith("cancel:") && id.length > "cancel:".length) {
    return { screen: "calendar", lessonId: id.slice("cancel:".length) };
  }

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

/** Serialisiert ein Ziel für Transportwege, die nur Strings tragen (Intent-Extra). */
export function encodeNotificationTarget(target: NotificationTarget): string {
  return JSON.stringify(target);
}

/** 3495bs: where a coarse tap was resolved to (the probe listens, see diagnostics.ts). */
export const NOTIFICATION_TARGET_RESOLVED_EVENT = "aregoland-notification-target-resolved";

/** Diagnose line of a redeemed or lapsed tap (the probe listens, see diagnostics.ts). */
export const NOTIFICATION_TAP_CLAIM_EVENT = "aregoland-notification-tap-claim";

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
