import type { ReactNode } from "react";

/**
 * Zentraler Toast-Store — der EINE Weg für kurze Einblendungen (Bestätigung,
 * Hinweis, Warnung, Fehler). `showAppToast()` ist von überall aufrufbar
 * (Komponenten UND Hooks/Listener ohne React-Kontext); gerendert wird genau
 * einmal über den `AppToastHost` in App.tsx. Kein `document.createElement`,
 * keine pro-Screen nachgebauten fixed-Overlays mehr.
 *
 * Toasts STAPELN sich (neuester unten), Deckel `MAX_TOASTS`. Läuft der Stapel
 * über, fliegt der älteste Toast OHNE Aktions-Knöpfe zuerst raus — ein
 * Aktions-Toast (z.B. die Zulassen/Ablehnen-Anfrage eines Kindes) wartet auf
 * eine Antwort und darf nicht von beliebigen Hinweis-Toasts verdrängt werden.
 * Antippen (onClick) und Aktions-Knöpfe schließen ihren Toast automatisch
 * (macht der Host, einmalig — kein Doppel-Auslösen).
 */

/** Aktions-Knopf im Toast (z.B. „Annehmen" oder „Zulassen"/„Ablehnen"). */
export interface AppToastAction {
  label: string;
  onAction: () => void;
}

export interface AppToastInfo {
  text: string;
  /**
   * Farb-Rolle: `info`/`success` → Akzent (success mit Häkchen-Icon),
   * `warning` → Warn-Rolle (amber), `danger` → Gefahr-Rolle (rot).
   */
  type: "info" | "success" | "warning" | "danger";
  /** Eigenes Icon statt des Rollen-Icons (z.B. Modul-Icon). */
  icon?: ReactNode;
  /** Anzeige-Dauer bis zum Auto-Ausblenden; Default 6000 ms. */
  durationMs?: number;
  /** Ganzer Toast antippbar (öffnet z.B. den Chat); schließt danach automatisch. */
  onClick?: () => void;
  /** Ein einzelner Aktions-Knopf (Kurzform von `actions`). */
  actionLabel?: string;
  onAction?: () => void;
  /** Mehrere Aktions-Knöpfe. */
  actions?: AppToastAction[];
}

/** Interner Zustand: `id` ist der Schlüssel für Timer, Animation und Schließen. */
export interface ActiveAppToast extends AppToastInfo {
  id: number;
}

type AppToastListener = (toasts: ActiveAppToast[]) => void;

const MAX_TOASTS = 3;

let toasts: ActiveAppToast[] = [];
let nextId = 1;
const listeners = new Set<AppToastListener>();

function emit() {
  for (const listener of listeners) listener(toasts);
}

function hasActions(toast: ActiveAppToast): boolean {
  return Boolean(toast.actions?.length || (toast.actionLabel && toast.onAction));
}

/**
 * Toast zeigen. `null` schließt alle (signaturkompatibel zum früheren
 * `setToast`, das als Prop durch die Hooks gereicht wurde).
 */
export function showAppToast(toast: AppToastInfo | null): void {
  if (!toast) {
    hideAppToast();
    return;
  }
  // Flut-Schutz (Support #64): Einen text- UND typgleichen Hinweis-Toast, der schon
  // im Stapel steht, nicht ein zweites Mal stapeln — sonst überschwemmt eine
  // wiederholte Quelle (z.B. re-gesendete Familien-Sync-Meldungen) den Bildschirm.
  // Greift nur bei aktuell SICHTBAREN Duplikaten; ist der erste weg (Auto-Ausblenden),
  // erscheint eine spätere echte Wiederholung wieder normal. Aktions-Toasts
  // (Kind-Anfragen mit Knöpfen) sind NIE Dupe-gefiltert — jede braucht ihre Antwort.
  const incomingHasActions = Boolean(toast.actions?.length || (toast.actionLabel && toast.onAction));
  if (!incomingHasActions
      && toasts.some((t) => t.text === toast.text && t.type === toast.type && !hasActions(t))) {
    return;
  }
  const next = [...toasts, { ...toast, id: nextId++ }];
  if (next.length > MAX_TOASTS) {
    const dropIdx = next.findIndex((t) => !hasActions(t));
    next.splice(dropIdx === -1 ? 0 : dropIdx, 1);
  }
  toasts = next;
  emit();
}

/** Einen Toast (per id) schließen — ohne id: alle. */
export function hideAppToast(id?: number): void {
  if (toasts.length === 0) return;
  const next = id === undefined ? [] : toasts.filter((t) => t.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
}

/**
 * Steht gerade ein Toast mit genau diesem Text auf dem Schirm?
 *
 * Für Aufrufer, die ihren eigenen Hinweis nicht stapeln wollen. Der
 * Dupe-Schutz oben greift bei Aktions-Toasts BEWUSST nicht — eine Kind-Anfrage
 * mit Knöpfen braucht jede ihre Antwort. Ein Hinweis, der nur zufällig einen
 * Knopf trägt, braucht das nicht, und ohne diese Frage stapelte er sich bis
 * `MAX_TOASTS` (2037ad, gemessen: drei Kopien aus einem einzigen Anlass).
 * Wer das nicht will, fragt hier und entscheidet selbst — die Regel des Kanals
 * bleibt, wie sie ist.
 */
export function isAppToastShowing(text: string): boolean {
  return toasts.some((t) => t.text === text);
}

/** Für den AppToastHost: auf Stapel-Änderungen hören. Liefert den Unsubscriber. */
export function subscribeAppToast(listener: AppToastListener): () => void {
  listeners.add(listener);
  listener(toasts);
  return () => {
    listeners.delete(listener);
  };
}
