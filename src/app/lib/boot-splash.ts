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

/**
 * Dieselbe Gestalt wie der `#boot-splash` aus index.html (Card 0.1.76): ein
 * Objekt, Wortmarke zuerst, darunter der Spinner und die drei leeren Plätze.
 * Kein `role`, kein `aria-label` am Rahmen — ein Name am Bereich verschluckt
 * seinen Inhalt, und der Dokument-Titel nennt Aregoland schon.
 */
function makeSplash(): HTMLElement {
  const el = document.createElement("div");
  el.id = SPLASH_ID;
  const mark = document.createElement("div");
  mark.className = "boot-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "Aregoland";
  const spinner = document.createElement("div");
  spinner.className = "boot-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const alert = document.createElement("div");
  alert.id = "boot-alert";
  alert.className = "boot-say";
  alert.setAttribute("role", "alert");
  const say = document.createElement("div");
  say.id = "boot-say";
  say.className = "boot-say";
  say.setAttribute("role", "status");
  const act = document.createElement("div");
  act.id = "boot-act";
  act.className = "boot-act";
  el.append(mark, spinner, alert, say, act);
  return el;
}

/**
 * Vor einem gewollten Reload den Splash einblenden und erst nach einem echten
 * Frame neu laden — so überblendet der alte Inhalt in den Ladezustand statt
 * hart zu verschwinden bzw. weiß zu blitzen. Fällt auf einen direkten Reload
 * zurück, wenn kein DOM verfügbar ist.
 */
export function reloadWithTransition(): void {
  if (typeof window === "undefined") return;
  if (typeof document === "undefined" || !document.body) {
    window.location.reload();
    return;
  }
  try {
    if (!document.getElementById(SPLASH_ID)) {
      document.body.appendChild(makeSplash());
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
