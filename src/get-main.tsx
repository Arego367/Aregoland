/**
 * Aregoland — Bundle-Einstieg für `aregoland.eu/get/<token>` (Sub 1254c).
 *
 * Eigener kleiner Bundle, kein Haupt-App-Code. Selbst-Unregister eines
 * eventuell vorhandenen Service-Workers, dann React-Render.
 */

import { createRoot } from 'react-dom/client';
import ReceiverApp from './app/get/ReceiverApp';
import './styles/index.css';

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    for (const reg of regs) reg.unregister();
  }).catch(() => { /* ignore */ });
}
if (typeof caches !== 'undefined') {
  caches.keys().then((keys) => {
    for (const key of keys) caches.delete(key);
  }).catch(() => { /* ignore */ });
}

const root = createRoot(document.getElementById('root')!);
root.render(<ReceiverApp />);
