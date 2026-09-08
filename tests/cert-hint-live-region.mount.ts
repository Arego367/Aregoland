/**
 * Test-Helfer zu `cert-hint-live-region.spec.ts` (Aufgabe 1657g).
 *
 * Liegt wie die anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Nur der Dev-Server lädt das; in den
 * Produktions-Build geht es nicht ein.
 *
 * Gemessen wird EINE Sache, und zwar die, die der Griff aus 1657a wirklich
 * braucht: bleibt die Live-Region beim Übergang DERSELBE DOM-Knoten? Der leere
 * `role="status"`-Bereich steht nur dafür da — eine Sprachausgabe liest eine
 * Live-Region nur vor, wenn sich deren INHALT ändert, während sie schon im Baum
 * steht (**R5**). Kommt sie zusammen mit ihrem Text herein, sagt sie nichts.
 *
 * Warum das nicht die bestehenden Läufe schon halten: `space-anchor-notice`
 * fragt, OB ein `role="status"` mit `aria-live="polite"` da ist — das ist auch
 * dann wahr, wenn der Knoten gerade frisch entstanden ist. `cert-hint-locked`
 * fragt den Vorlese-Baum hinter einer Sperre (**S16**). Die Knoten-IDENTITÄT
 * über den Übergang fragte bis 1657g niemand, und genau daran ist der erste
 * Anlauf des Griffs gescheitert (Befund des Prüfers, 1657g): beide Zweige gaben
 * ein `div` an derselben Stelle, React verwendete den Knoten weiter, und dabei
 * verlor er `role` und `aria-live`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import GuardianCertBanner from '@/app/components/GuardianCertBanner';

const HOST_ID = 'cert-hint-live-region-host';
/** Die Marke, an der wir denselben Knoten später wiedererkennen. */
const MARKE = 'data-probe1657';

function host(): HTMLElement {
  return document.getElementById(HOST_ID) as HTMLElement;
}

/**
 * Die Welt VOR dem Fall: Fingerabdruck-Konto, ein zweites eigenes Gerät, keine
 * Beglaubigung — aber weder Kontakt noch Kind noch Kreis. `deviceCertHintCase`
 * gibt darum `"none"`, und es steht nur der leere Melde-Bereich.
 *
 * Bewusst über die echten Speicher-Schlüssel gelegt und NICHT über einen
 * gestellten Rückgabewert: so misst der Lauf denselben Weg, den die App geht.
 */
export function mountLeer(): void {
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'a'.repeat(24),
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    keyType: 'android-keystore', keystoreAlias: 'probe',
    createdAt: '2026-01-01T00:00:00.000Z', displayName: 'Probe',
  }));
  localStorage.setItem('aregoland_account_devices', JSON.stringify({
    ['a'.repeat(24)]: { deviceId: 'a'.repeat(24), publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, isMain: true, updatedAt: '2026-02-01T00:00:00.000Z' },
    ['b'.repeat(24)]: { deviceId: 'b'.repeat(24), publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, isMain: false, updatedAt: '2026-02-01T00:00:00.000Z' },
  }));

  const el = document.createElement('div');
  el.id = HOST_ID;
  el.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(el);
  createRoot(el).render(React.createElement(GuardianCertBanner));
}

/**
 * Den heutigen Melde-Bereich markieren. Gibt zurück, was vorher dastand — der
 * POSITIVE ANKER: ohne einen markierten, leeren `role="status"`-Knoten hat der
 * Aufbau nicht getragen, und alles danach misst gegen nichts. Der Lauf muss
 * dann ROT werden statt still zu bestehen (1562at).
 */
export function markiereBereich(): { da: boolean; rolle: string | null; live: string | null; text: string } {
  const bereich = host().querySelector('[role="status"]') as HTMLElement | null;
  if (bereich) bereich.setAttribute(MARKE, '1');
  return {
    da: !!bereich,
    rolle: bereich?.getAttribute('role') ?? null,
    live: bereich?.getAttribute('aria-live') ?? null,
    text: (bereich?.textContent ?? '').trim(),
  };
}

/**
 * Den Fall MITTEN IN DER SITZUNG herstellen — ohne Neuladen, ohne Neu-Mounten.
 * Genau der Weg, für den der Griff gebaut ist: jemand kommt in einen Kreis, der
 * Banner hört das Ereignis und rechnet neu.
 */
export function loeseKreisAus(): void {
  localStorage.setItem('aregoland_group_members', JSON.stringify({
    g1: [{ deviceId: 'a'.repeat(24), name: 'ich', role: 'owner' }],
  }));
  window.dispatchEvent(new CustomEvent('aregoland-group-members-changed', { detail: { groupId: 'g1' } }));
}

/**
 * Ablesen, was aus dem Übergang geworden ist.
 *
 * `derselbeKnoten` ist die eigentliche Frage: trägt die Region, in der jetzt
 * der Text steht, noch unsere Marke von vorhin? Heißt sie nein, ist sie ein
 * NEUER Knoten und kam mit ihrem Text herein — der Griff tut dann nichts.
 */
export function messeNachher(): {
  textDa: boolean;
  bereichDa: boolean;
  derselbeKnoten: boolean;
  rolle: string | null;
  live: string | null;
  markeVerloren: boolean;
} {
  const bereich = host().querySelector('[role="status"]') as HTMLElement | null;
  const markiert = host().querySelector(`[${MARKE}]`) as HTMLElement | null;
  const text = (host().textContent ?? '').trim();
  return {
    textDa: text.length > 0,
    bereichDa: !!bereich,
    derselbeKnoten: !!bereich && !!markiert && bereich === markiert,
    rolle: bereich?.getAttribute('role') ?? null,
    live: bereich?.getAttribute('aria-live') ?? null,
    // Der Knoten von vorhin ist noch da, hat aber seine Rolle verloren — genau
    // das Bild aus dem Befund. Eigenes Feld, damit die Meldung den Unterschied
    // zu „Knoten ganz weg" benennen kann.
    markeVerloren: !!markiert && markiert.getAttribute('role') !== 'status',
  };
}
