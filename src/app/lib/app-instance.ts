/**
 * Eine laufende App je Browser-Profil (Deckblatt 1902z, **L6**, **P16**).
 *
 * DER BEFUND (1902x). Zwei Fenster (Tabs) desselben Browser-Profils liefen
 * beide die ganze App über DENSELBEN Speicher. Jedes hielt seine eigene Kopie
 * im Arbeitsspeicher und schrieb sie ganz zurück — `saveHistory` (`chats.ts`)
 * schreibt den Verlauf, den DIESES Fenster kennt. Ben schrieb B2 im einen
 * Fenster; das andere kannte B2 nie und schrieb beim nächsten Speichern seinen
 * Stand darüber: B2 war von Bens Gerät verschwunden, Anna hatte ihn. Dieses
 * Muster — die ganze Liste aus dem eigenen Arbeitsspeicher zurückschreiben —
 * steckt in fast jedem Speicher der App (Verläufe, Kontakte, Warteschlangen,
 * Termine …). Dazu sah das zweite Fenster nie, was das erste empfing, und es
 * weckte beim Senden die Gegenseite, obwohl es die Leitung nicht hielt.
 *
 * DIE ANTWORT ist nicht, jeden Speicher zusammenführbar zu machen, sondern die
 * Ursache zu schließen: es läuft nur EINE App je Profil. Welche, beantwortet
 * die Web Locks API des Browsers (**A13**, wie die Leitung in 1902d) — und zwar
 * hier, VOR dem ersten App-Modul (`main.tsx`): der App-Code liest und schreibt
 * den Speicher schon beim Laden. Ein Fenster ohne die Sperre startet die App
 * gar nicht; es zeigt auf dem Startbildschirm, warum, und den einen Weg
 * hinaus. Es kann darum nichts überschreiben, nichts Veraltetes zeigen, nichts
 * senden, niemanden wecken und keinem Raum beitreten.
 *
 * DER WECHSEL OHNE ÜBERLAPPUNG. „Hier verwenden" stiehlt nicht zuerst, sondern
 * BITTET das haltende Fenster über einen `BroadcastChannel`, zurückzutreten.
 * Es lädt neu; die Sperre gibt der Browser erst frei, wenn seine Seite
 * wirklich weg ist — also nach seinem letzten Schreibvorgang —, und dann an
 * das wartende Fenster, das in seiner Schlange steht. Erst dann läuft hier die
 * App an und liest den Speicher. Wer stehlen würde, läse den Speicher, während
 * das andere noch schreibt. Nur wenn das haltende Fenster nicht antwortet
 * (eingefroren), wird nach {@link STEAL_AFTER_MS} doch gestohlen; das
 * bestohlene lädt dann neu, sobald es wieder läuft.
 *
 * Geht das haltende Fenster zu, bekommt das wartende die Sperre von selbst und
 * startet.
 *
 * In der App auf dem Handy und in der Desktop-Hülle gibt es ein Fenster; die
 * Sperre ist dort immer frei. Ohne Web Locks im Browser startet jedes Fenster
 * wie bisher.
 *
 * TEXT: nur Deutsch, fest hier und nicht aus einer Sprachdatei — an dieser
 * Stelle ist noch keine geladen (dieselbe Begründung wie `boot-stuck-notice.ts`).
 * Titel und Knopf sind die des Hinweises in der Banner-Zeile
 * (`settings.lineElsewhere*`, **A22**); `tests/app-instance.spec.ts` hält sie
 * gleich.
 */

import { showBootReason } from "@/app/lib/boot-splash";

/** Name der Sperre: wer sie hält, läuft die App. */
export const APP_INSTANCE_LOCK = "aregoland-app-instance";
const CHANNEL = "aregoland-app-instance";
/** So lange wartet „Hier verwenden" auf das Zurücktreten, bevor es stiehlt. */
export const STEAL_AFTER_MS = 3_000;

/**
 * 6694: how long a page the Apple shell put in place of its own dead or hung
 * one waits for the lock before it takes it. Long enough for the old page's
 * ordinary end; far below the 60 s the shell gives the page for its first word.
 */
export const REPLACED_TAKE_AFTER_MS = 5_000;

/**
 * 6694: the Apple shell sets this in every web view that replaces the one
 * before (`ShellWebView.swift`, `makeShellWebView`). The app has one window
 * there, so whoever still holds the lock is the retired page: on 22.12.2026 a
 * frozen page process kept it, and each fresh page stood on the notice below,
 * which nobody taps.
 */
function replacesOwnPage(): boolean {
  return (window as { __aregolandPageReplaced?: boolean }).__aregolandPageReplaced === true;
}

export const STAND_BACK_TEXT = {
  title: "Aregoland ist in einem anderen Fenster offen",
  body:
    "Hier ist Aregoland deshalb nicht gestartet — zwei Fenster würden sich " +
    "gegenseitig überschreiben. Willst du hier weitermachen, hol Aregoland in " +
    "dieses Fenster; das andere ruht dann.",
  action: "Hier verwenden",
} as const;

let channel: BroadcastChannel | null = null;

/** 6067: this page stood on the notice before it got the app (read by main.tsx for the start line, 0.136). */
let waitedForOtherWindow = false;

/** Did this page wait for another window before the app came here (the stand-back notice stood)? */
export function claimWaited(): boolean {
  return waitedForOtherWindow;
}

/** 5681: set while the stand-back notice waits; read by public/boot-watchdog.js. */
const STAND_BACK_MARK = "data-boot-stand-back";

/** Die Sperre halten, solange diese Seite lebt, und auf die Bitte hören. */
function hold(): Promise<void> {
  channel?.addEventListener("message", (e: MessageEvent) => {
    if ((e.data as { type?: string } | null)?.type === "stand-back") window.location.reload();
  });
  return new Promise<void>(() => { /* bis die Seite geht */ });
}

/** Der Startbildschirm war der Grund — jetzt startet die App hier. */
function clearStandBack(): void {
  document.documentElement.removeAttribute(STAND_BACK_MARK);
  document.getElementById("boot-alert")?.replaceChildren();
  document.getElementById("boot-act")?.replaceChildren();
}

/**
 * Die App in diesem Fenster starten dürfen. Löst auf, sobald dieses Fenster
 * die Sperre hält — sofort, wenn sie frei ist; sonst steht bis dahin der
 * Hinweis da.
 */
export function claimAppInstance(answered: () => void = () => {}): Promise<void> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) { answered(); return Promise.resolve(); }
  channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;
  // Verliert dieses Fenster die Sperre (gestohlen), läuft hier nichts weiter.
  const lost = () => window.location.reload();

  return new Promise<void>((start) => {
    locks.request(APP_INSTANCE_LOCK, { ifAvailable: true }, (lock) => {
      // 5681: the lock answered — main.tsx's start deadline over the claim ends here.
      answered();
      if (lock) {
        start();
        return hold();
      }
      standBack(locks, start, lost);
      return undefined;
    }).catch(lost);
  });
}

function standBack(locks: LockManager, start: () => void, lost: () => void): void {
  waitedForOtherWindow = true;
  let running = false;
  const take = (): Promise<void> => {
    running = true;
    clearStandBack();
    start();
    return hold();
  };
  // In die Schlange: geht das andere Fenster, kommt die Sperre hierher.
  const queue = new AbortController();
  locks.request(APP_INSTANCE_LOCK, { signal: queue.signal }, take).catch(() => {
    if (!queue.signal.aborted) lost();
  });
  // 5681: the test world's boot watchdog (public/boot-watchdog.js) leaves a
  // page that waits for the other window alone.
  document.documentElement.setAttribute(STAND_BACK_MARK, "");
  const takeOver = () => {
    channel?.postMessage({ type: "stand-back" });
    setTimeout(() => {
      if (running) return;
      queue.abort();
      locks.request(APP_INSTANCE_LOCK, { steal: true }, take).catch(lost);
    }, STEAL_AFTER_MS);
  };
  if (replacesOwnPage()) setTimeout(() => { if (!running) takeOver(); }, REPLACED_TAKE_AFTER_MS);
  showBootReason({
    title: STAND_BACK_TEXT.title,
    body: STAND_BACK_TEXT.body,
    action: {
      label: STAND_BACK_TEXT.action,
      onAction: takeOver,
    },
  });
}
