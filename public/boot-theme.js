/*
 * Boot-Theme (Aufgabe 799v) — Dunkel-/Hell-Modus VOR dem ersten Paint setzen,
 * ohne aufs JS-Bundle zu warten (kein Theme-Blitz beim Start).
 *
 * War früher ein Inline-<script> in index.html. Für die strenge CSP des
 * eingebetteten Bundles (`script-src 'self'`, Weg A) muss es eine externe,
 * gleich-Origin-Datei sein — inline wäre nur mit 'unsafe-inline' oder einem
 * Hash erlaubt. Als klassisches (nicht `defer`/`module`) <script> im <head>
 * läuft es weiterhin synchron vor dem Body-Paint; die Datei liegt lokal
 * (Bundle bzw. gleicher Server), der Extra-Request ist vernachlässigbar.
 */
(function () {
  try {
    // Hell oder Dunkel (0.1.92): dieselbe Regel wie readThemeMode in
    // src/app/lib/theme.ts — wer eine ändert, ändert beide. "false" (alt) und
    // "light" heißen hell, "dark" dunkel; alles andere — auch das alte "true",
    // das früher bei jeder Änderung mitgeschrieben wurde — ist „Wie das Gerät".
    // Gefragt wird nach `light`, nicht nach `dark` (wie public-theme.js): ein
    // Browser ohne Antwort fällt so auf dunkel.
    var raw = localStorage.getItem('aregoland_dark_mode');
    var dark;
    if (raw === 'light' || raw === 'false') dark = false;
    else if (raw === 'dark') dark = true;
    else dark = !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    var el = document.documentElement;
    el.classList.add(dark ? 'dark' : 'light');
    var s = el.style;
    s.setProperty('--boot-bg', dark ? '#1c1c1c' : '#fafafa');
    s.setProperty('--boot-fg', dark ? '#f2f2f2' : '#1e1e1e');
    s.setProperty('--boot-ring', dark ? 'rgba(255,255,255,.20)' : 'rgba(0,0,0,.15)');
    s.setProperty('--boot-accent', dark ? '#6ea0ff' : '#2d5fd0');
    el.style.background = dark ? '#1c1c1c' : '#fafafa';
  } catch (e) { /* localStorage gesperrt — Default-Splash greift */ }
})();
