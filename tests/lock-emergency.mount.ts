/**
 * Test-Helfer zu `lock-emergency.spec.ts` (Aufgabe 1033 Sub c).
 *
 * Mountet die beiden Vollbild-Sperren, die bis dahin GAR keinen Weg zur
 * Notfall-Hilfe hatten — die PIN/Biometrie-Sperre und das Sicherheits-Gate.
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert; in den Produktions-Build geht es nicht ein.
 *
 * Die Stil-Wurzeln kommen mit, weil die EAA-Messung die ECHTEN Klassen messen
 * soll und nicht nackte Knöpfe (dasselbe Muster wie `lock-screen.mount.ts`).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '@/styles/index.css';
import '@/styles/app-lock.css';
import LockScreen from '@/app/components/LockScreen';
import SecurityGateScreen from '@/app/components/SecurityGateScreen';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'lock-emergency-host';

const LOCK_KEY = 'aregoland_app_lock';

let mounted: Root | null = null;

/**
 * Der Merker, an dem hängt, ob die Sperre etwas freigegeben hat. `onUnlock()`
 * ist der EINZIGE Weg, auf dem der `LockScreen` die App wieder hergibt — bleibt
 * er ungerufen, hat der Notfall-Weg die Sperre nicht angerührt.
 */
let unlocked = false;
export function wasUnlocked(): boolean {
  return unlocked;
}

async function prepareHost(): Promise<HTMLElement> {
  await i18n.changeLanguage('de');
  unlocked = false;
  mounted?.unmount();
  mounted = null;
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  return host;
}

/**
 * PIN-Sperre. Der Hash ist eine Attrappe — geprüft wird nur, DASS ein Faktor
 * eingetragen ist; die Ansicht braucht keine gültige PIN. Biometrie bleibt aus,
 * sonst liefe beim Mounten der Auto-Versuch mit.
 */
export async function mountLockScreen(): Promise<void> {
  localStorage.setItem(
    LOCK_KEY,
    JSON.stringify({ pin: { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200_000 } }),
  );
  const host = await prepareHost();
  mounted = createRoot(host);
  mounted.render(React.createElement(LockScreen, { onUnlock: () => { unlocked = true; } }));
  await new Promise((r) => setTimeout(r, 250));
}

/** Sicherheits-Gate. Hier gibt es nichts aufzusperren — es hebt sich von selbst. */
export async function mountSecurityGate(): Promise<void> {
  const host = await prepareHost();
  mounted = createRoot(host);
  mounted.render(React.createElement(SecurityGateScreen, { reason: 'offline' }));
  await new Promise((r) => setTimeout(r, 250));
}
