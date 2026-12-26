/**
 * Wohin eine angetippte Meldung führt — die Seite (4454ay, aus
 * notification-target.ts herausgelöst).
 *
 * EISERNE REGEL wie dort: das Ziel wird rein lokal aufgelöst, es reist nie
 * über Push oder Server.
 *
 * 4454ay: the rules are the core's (card 0 part `delivery`,
 * `transport::delivery::tap`, card 0 0.134.8) — which target from outside is
 * taken and what is kept of it, the exact targets a poster builds, the tap
 * reservation with its windows and its diagnostic lines, a shell's tap by its
 * running number. Here: the buffer until the app listens, the events, the
 * stored tap number, the three ways in (shell, worker, address fragment).
 * Kept apart from notification-target.ts on purpose: the service worker
 * imports that file and has no core — nothing here may travel into it.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { deliveryAct, deliveryAsk } from "@/app/lib/core/delivery-core";
import { loadIdentity } from "@/app/auth/identity";
import { loadPersistedChats } from "@/app/lib/chats";
import { wakeKeysOfChat } from "@/app/lib/wake-target-chat";
import {
  NOTIFICATION_TARGET_EVENT,
  NOTIFICATION_TAP_PROBE_EVENT,
  NOTIFICATION_TAP_SETTLED_EVENT,
  NOTIFICATION_TAP_CLAIM_EVENT,
  NOTIFICATION_TARGET_FRAGMENT,
  type NotificationTarget,
  type NotificationTapOutcome,
} from "@/app/lib/notification-target";

/** One exact target, built by the core (`ntBuild`). */
function built(kind: string, a?: string, b?: string, kids?: boolean): NotificationTarget {
  return deliveryAsk<NotificationTarget>({ q: "ntBuild", kind, a: a ?? null, b: b ?? null, ...(kids ? { kids } : {}) });
}

/**
 * Genaues Ziel für ein lokal aufgelöstes Haus — mit Kanal, wenn bekannt.
 * Ohne Haus-Kennung bleibt es die Haus-Übersicht: lieber die richtige Ecke als
 * die Startseite.
 */
export function targetForSpace(spaceId?: string, channelId?: string): NotificationTarget {
  return built("space", typeof spaceId === "string" ? spaceId : undefined, typeof channelId === "string" ? channelId : undefined);
}

/** 2702: a wish in a house's Wünsche tab — the answer notice opens it. */
export function targetForWish(spaceId: string, wishId: string): NotificationTarget {
  return built("wish", spaceId, wishId);
}

/** 3454: exact target for a place in the Kreis — a group, or the children window. */
export function targetForKreis(place: { groupId: string } | { kids: true }): NotificationTarget {
  return "kids" in place ? built("kreis", undefined, undefined, true) : built("kreis", place.groupId);
}

/** 5561: a Nest's page by its key (`nestAttentionKey`) — the Nest notice opens it at its box. */
export function targetForNest(nestKey: string): NotificationTarget {
  return built("nest", nestKey);
}

/** 6878: a folder of the own cloud — the answer to a delete request opens it. */
export function targetForCloudFolder(folderId: string): NotificationTarget {
  return built("cloudFolder", folderId);
}

/** Genaues Ziel für einen lokal aufgelösten Chat. */
export function targetForChat(chatId: string): NotificationTarget {
  return built("chat", chatId);
}

/**
 * Prüft eine von außen kommende Struktur und gibt ein sauberes Ziel zurück.
 * Alles, was nicht passt, wird verworfen (`null`) — die Empfangsseite darf sich
 * nie auf ungeprüfte Felder verlassen, egal ob sie aus `notification.data`, aus
 * einem Intent-Extra oder aus einem `postMessage` kommen.
 */
export function decodeNotificationTarget(raw: unknown): NotificationTarget | null {
  // The intent extra carries the target as JSON text (extras are flat); any
  // other shape goes over as JSON.stringify writes it — what the core reads.
  let text: string | undefined;
  try { text = typeof raw === "string" ? raw : JSON.stringify(raw); } catch { return null; }
  return deliveryAsk<NotificationTarget | null>({ q: "ntDecode", raw: text ?? null, form: typeof raw === "string" ? "text" : "value" });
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

// The windows (30 s, a coarse tap 180 s — 3495be) and the reservation itself
// are the core's (`ntNote`/`ntClaim`/… — `transport::delivery::tap`); each
// answers the diagnostic line, which is written here.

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


type ClaimLine = { outcome: ClaimOutcome; ageS: number; coarse: boolean } | null;

function writeClaim(line: ClaimLine): void {
  if (line) probeClaim(line.outcome, line.ageS * 1000, line.coarse);
}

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
  writeClaim(deliveryAct<ClaimLine>({ op: "ntNote", target: target ? JSON.stringify(target) : null, now: Date.now() }));
}

/** 3522bc: a file head arrived while a tap waited, but could not redeem it — said in the probe. */
export function noteTapNotRedeemed(reason: string): void {
  writeClaim(deliveryAct<ClaimLine>({ op: "ntNotHere", reason, now: Date.now() }));
}

/** The wake keys of a chat by its id or (a group's message) its room; none when unreadable. */
function keysOfChat(chatId: string): string[] {
  try {
    const row = loadPersistedChats().find((c) => c.id === chatId || c.roomId === chatId);
    return wakeKeysOfChat(row, row?.id ?? chatId, loadIdentity()?.deviceId ?? "");
  } catch { return []; }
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
  type Claim = { claimed: boolean; probe: ClaimLine; needs?: string };
  const claim = { op: "ntClaim", chat: chatId, now: Date.now() };
  let r = deliveryAct<Claim>(claim);
  // 7100: a tap whose notice carried chat tags is redeemed only by a chat they
  // name — the core asks for this chat's keys to compare.
  if (r.needs) r = deliveryAct<Claim>({ ...claim, keys: keysOfChat(chatId) });
  writeClaim(r.probe);
  return r.claimed;
}

/** Vormerkung fallen lassen — z.B. wenn der Nutzer selbst weiternavigiert. */
export function dropNotificationTap(reason = "navigated"): void {
  writeClaim(deliveryAct<ClaimLine>({ op: "ntDrop", reason, now: Date.now() }));
}

/**
 * 3454: does news arriving in the Kreis now redeem a tapped coarse „Neues im
 * Kreis"? `true` once, within the window — the caller then opens that place.
 */
export function claimCircleTap(now = Date.now()): boolean {
  return deliveryAct<boolean>({ op: "ntCircle", now });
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
    const raw = readLocal(LAST_NATIVE_TID_KEY);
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
    const verdict = deliveryAsk<"duplicate" | "undecodable" | "take">({ q: "ntVerdict", decoded: target !== null, tid, last: readLastNativeTid() });

    let outcome: NotificationTapOutcome;
    if (verdict === "duplicate") {
      outcome = "duplicate";
    } else if (verdict === "undecodable" || !target) {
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

