/**
 * Test-Helfer zu `draft-input.spec.ts` (Support #91). Liegt bewusst unter
 * tests/ (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Vorbild: `app-toast.mount.ts`.
 *
 * Gemountet wird ein Textfeld auf dem ECHTEN `useDraft`-Hook, also derselbe
 * Weg, den Chat, Support-Anliegen und Tagebuch nehmen. Am Code allein sieht man
 * nicht, ob ein Entwurf einen Neuaufbau übersteht — nur am echten Ab- und
 * Wieder-Aufbau im Browser.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useDraft } from '@/app/hooks/use-draft';

export const HOST_ID = 'draft-test-host';

let root: Root | null = null;

/** Vom Test gesetzt: schließt „Abschicken" das Blatt im selben Klick? */
let closesOnSend = false;
let closeSheet: (() => void) | null = null;

function DraftField({ draftKey }: { draftKey: string | null }) {
  const [text, setText, clear] = useDraft(draftKey);
  return React.createElement('div', null,
    React.createElement('textarea', {
      id: 'draft-field',
      'aria-label': 'Testfeld',
      value: text,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value),
    }),
    // „Abschicken" wie im echten Code: Entwurf abschließen und — je nach
    // Prüfling — im SELBEN Klick das Blatt zumachen. Genau diese Kombination
    // ließ früher den abgeschickten Text als Entwurf liegen: React fasst beide
    // Aktualisierungen zusammen, das Kind rendert nie mehr mit leerem Feld.
    React.createElement('button', {
      id: 'draft-send',
      onClick: () => {
        clear();
        if (closesOnSend) closeSheet?.();
      },
    }, 'Abschicken'),
  );
}

/** Blatt mit Rahmen: „Abschicken" nimmt die Eingabe im selben Klick aus dem Baum. */
function Sheet({ draftKey }: { draftKey: string | null }) {
  const [open, setOpen] = React.useState(true);
  closeSheet = () => setOpen(false);
  return open ? React.createElement(DraftField, { draftKey }) : null;
}

function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    document.body.appendChild(el);
    // Die echte App aus dem Weg räumen — sie liegt sonst über dem Feld und
    // fängt Klicks ab. Ausblenden statt entfernen, damit sie nichts merkt.
    const appRoot = document.getElementById('root');
    if (appRoot) appRoot.style.display = 'none';
  }
  return el;
}

/**
 * Das Feld aufbauen (bzw. auf einen anderen Schlüssel umschalten).
 * `withClose`: „Abschicken" nimmt die Eingabe im selben Klick aus dem Baum —
 * so verhalten sich die echten Blätter und Dialoge.
 */
let sheetNonce = 0;

export function mountDraftField(draftKey: string | null, withClose = false): void {
  closesOnSend = withClose;
  if (!root) root = createRoot(host());
  if (withClose) {
    // Frischer React-Schlüssel je Aufruf: „Blatt erneut öffnen" muss eine neue
    // Instanz sein, sonst bliebe der `open`-Zustand des geschlossenen Blattes
    // stehen und das Feld käme nie wieder.
    sheetNonce += 1;
    root.render(React.createElement(Sheet, { draftKey, key: `sheet-${sheetNonce}` }));
    return;
  }
  // Ohne Rahmen bewusst OHNE Schlüssel: derselbe Baum bleibt stehen, damit der
  // Schlüssel-Wechsel im Hook geprüft wird und nicht ein Neuaufbau.
  root.render(React.createElement(DraftField, { draftKey }));
}

/**
 * Das Feld abbauen — stellt den Neuaufbau der Oberfläche nach: die Komponente
 * ist weg, ihr React-State ist weg, nur der lokale Entwurf bleibt.
 */
export function unmountDraftField(): void {
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
}

/**
 * Den Anruf-Fall nachstellen: die App geht in den Hintergrund. Genau hier muss
 * der Entwurf ohne Verzögerung geschrieben werden — danach darf Android den
 * Prozess jederzeit abräumen.
 */
export function goToBackground(): void {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

export function backToForeground(): void {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Was wirklich im lokalen Speicher steht (ohne den Hook zu fragen). */
export function storedDraft(key: string): string | null {
  return localStorage.getItem(`aregoland_draft:${key}`);
}

export function clearStoredDrafts(): void {
  for (const k of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) as string) /* not Object.keys: behind the device vault (0.88) that lists sealed names */) {
    if (k.startsWith('aregoland_draft:')) localStorage.removeItem(k);
  }
}
