/**
 * Boot-/Reload-Splash (Support #54).
 *
 * Der statische `#boot-splash` aus index.html deckt den weißen Screen zwischen
 * Navigation und erstem React-Paint — beim Kaltstart UND beim stillen
 * Update-Reload (version-sync.ts). Er paint sofort beim HTML-Parsen, noch bevor
 * das JS-Bundle geladen ist. Hier zwei Helfer:
 *
 *   * {@link hideBootSplash} — nach dem ersten Render aus main.tsx: sanft
 *     ausblenden und aus dem DOM nehmen.
 *   * {@link reloadWithTransition} — vor einem gewollten Reload den Splash
 *     frisch einblenden, damit der alte Inhalt in den Ladezustand überblendet
 *     statt hart zu verschwinden. Der neue index.html bringt seinen eigenen
 *     `#boot-splash`, der nahtlos weiterläuft, bis die neue App rendert.
 */

const SPLASH_ID = "boot-splash";

// Deutlich über dem 8-s-Navigations-Timeout des Service Workers (src/sw.ts) —
// der Totmann greift nur, wenn selbst der Cache-Fallback die Navigation nicht
// zustande bringt.
const RELOAD_SPLASH_DEADMAN_MS = 15_000;

/** Splash nach dem ersten App-Render ausblenden und entfernen. */
export function hideBootSplash(): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById(SPLASH_ID);
  if (!el) return;
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    el.remove();
  };
  el.classList.add("boot-hide");
  el.addEventListener("transitionend", remove, { once: true });
  // Fallback: bei reduzierter Bewegung (kein Übergang) feuert kein transitionend.
  setTimeout(remove, 600);
}

function makeSplash(label: string): HTMLElement {
  const el = document.createElement("div");
  el.id = SPLASH_ID;
  el.setAttribute("role", "status");
  el.setAttribute("aria-label", label);
  const spinner = document.createElement("div");
  spinner.className = "boot-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const mark = document.createElement("div");
  mark.className = "boot-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "Aregoland";
  el.append(spinner, mark);
  return el;
}

/**
 * Vor einem gewollten Reload den Splash einblenden und erst nach einem echten
 * Frame neu laden — so überblendet der alte Inhalt in den Ladezustand statt
 * hart zu verschwinden bzw. weiß zu blitzen. Fällt auf einen direkten Reload
 * zurück, wenn kein DOM verfügbar ist.
 */
export function reloadWithTransition(label = "Aregoland wird aktualisiert"): void {
  if (typeof window === "undefined") return;
  if (typeof document === "undefined" || !document.body) {
    window.location.reload();
    return;
  }
  try {
    if (!document.getElementById(SPLASH_ID)) {
      document.body.appendChild(makeSplash(label));
    }
    // Totmann-Schalter (Frieren beim Öffnen): Kommt die Reload-Navigation nie
    // an (Netz ganz weg UND kein Cache-Fallback), lebt DIESES Dokument hinter
    // dem Splash weiter — der Nutzer säße vor einem ewigen Ladekreis. Dann den
    // Splash wieder lösen und die alte Seite zurückgeben. Bei erfolgreicher
    // Navigation stirbt das Dokument vorher, der Timer feuert nie.
    window.setTimeout(() => hideBootSplash(), RELOAD_SPLASH_DEADMAN_MS);
    // Zwei Frames warten, damit der Splash sicher einen Paint bekommt, bevor die
    // WebView für den Reload abgebaut wird.
    requestAnimationFrame(() => requestAnimationFrame(() => window.location.reload()));
  } catch {
    window.location.reload();
  }
}
