/**
 * Welches Haus auf der Wurzel steht — `aregoland.eu`, `aregoland.de`,
 * `aregoland.com` (Deckblatt 1420, Card 6.106; Aras 1342bz: „das der
 * Aregoland Haus direkt auf aregoland.de geht").
 *
 * Das Kürzel selbst liegt in nginx (`deploy/nginx/aregoland.conf`,
 * `$aregoland_wurzel_haus`) — an genau der Stelle, die auch entscheidet, ob die
 * Wurzel diese Seite überhaupt ausliefert. Ein Ort, kein zweiter, der davon
 * abweichen könnte. `/public-root` gibt den Wert zurück, wie er dort steht;
 * ohne Eintrag steht dort ein leerer String und die Wurzel bleibt die App.
 *
 * Warum danach NOCH einmal gefragt wird: „eingetragen" heißt nicht „lebendig".
 * Eine Haus-Adresse kann ruhen (1421l) oder mit ihrem Haus verschwinden — dann
 * antwortet `/public-space/<kürzel>` mit 404 bzw. ohne Haus, und `PublicSpace`
 * schriebe „Diese Seite existiert nicht" auf DREI Wurzel-Domains, Impressum
 * inklusive. In dem Fall geht die Wurzel dorthin zurück, wo sie vorher war: in
 * die App (**P16** — im Zweifel bleibt der Zustand stehen, der trägt).
 *
 * Die zweite Frage kostet nichts weiter: die Antwort ist 60 s
 * zwischengespeichert, und `PublicSpace` holt gleich darauf dieselbe Adresse.
 */

/** 3–40 Zeichen, klein, beginnt und endet alphanumerisch — wie der Antrag. */
export const SLUG_FORMAT = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;

/**
 * Ein Pfad-Abschnitt, sofern er als Haus-Kürzel durchgeht — sonst `null`.
 *
 * **Kleingeschrieben wird VOR der Prüfung** (1545). Jedes Haus hat seine AL-H-ID
 * als Adresse, und die schreibt Aras groß — `aregoland.eu/AL-H-1001D`, so wie
 * sie überall in der App steht. Gegen `SLUG_FORMAT` (nur Kleinbuchstaben) fiel
 * sie durch, `seitenZiel()` bekam `null` und schickte den Besucher in die App:
 * die Adresse ginge genau dann nicht auf, wenn ein Mensch sie abschreibt, wie
 * er sie sieht.
 *
 * Der Server faltet an derselben Stelle schon immer (`/public-space/<slug>`
 * kleint den Pfad und sein Muster nimmt Großbuchstaben an) — hier war die
 * einzige Stelle, an der die beiden auseinanderliefen. Bestehende Kürzel sind
 * klein; Falten macht also nur mehr erreichbar, nie weniger.
 */
export function extractSlug(path: string): string | null {
  if (!path) return null;
  const klein = path.toLowerCase();
  if (!SLUG_FORMAT.test(klein)) return null;
  return klein;
}

/**
 * 3398h: On the playground the page stands under `/haus/<kürzel>` — dev.'s
 * host serves the app and the API on single-segment paths (`/soft-blocks`,
 * `/spaces`, …), so a catch-all for `/<kürzel>` there would swallow them. Live
 * never sends `/haus/…` here (nginx answers it 404), so the prefix changes
 * nothing on aregoland.eu.
 */
export const DEV_PAGE_PREFIX = "haus/";

/** The path the short name is read from: without slashes at both ends and without the playground prefix. */
export function pagePath(pathname: string): string {
  const pfad = pathname.replace(/^\//, "").replace(/\/$/, "");
  return pfad.toLowerCase().startsWith(DEV_PAGE_PREFIX) ? pfad.slice(DEV_PAGE_PREFIX.length) : pfad;
}

/** Das Kürzel des Wurzel-Hauses, wenn es eins gibt und seine Seite trägt. */
export async function rootSpaceSlug(): Promise<string | null> {
  let slug: string | null;
  try {
    const antwort = await fetch("/public-root", { headers: { Accept: "application/json" } });
    if (!antwort.ok) return null;
    const gelesen: unknown = await antwort.json();
    const roh =
      typeof gelesen === "object" && gelesen !== null
        ? (gelesen as { slug?: unknown }).slug
        : null;
    // Der Wert kommt aus unserer eigenen Konfiguration und wird trotzdem
    // geprüft: ein Tippfehler in der nginx-Zeile soll hier enden und nicht als
    // Pfad in die nächste Anfrage wandern.
    slug = typeof roh === "string" ? extractSlug(roh) : null;
    if (!slug) return null;
  } catch {
    return null;
  }

  try {
    const antwort = await fetch(`/public-space/${encodeURIComponent(slug)}`);
    if (!antwort.ok) return null;
    const daten: unknown = await antwort.json();
    // `space` fehlt bei einer ruhenden Seite (`{ slug, dormant: true }`) genau
    // so wie bei einer, die es nicht mehr gibt. Beides ist derselbe Fall: die
    // Wurzel hat nichts zu zeigen.
    const traegt =
      typeof daten === "object" && daten !== null && !!(daten as { space?: unknown }).space;
    return traegt ? slug : null;
  } catch {
    return null;
  }
}

/** Was die Seite zeigen soll — genau die Eigenschaften, die `PublicSpace` braucht. */
export interface SeitenZiel {
  slug: string;
  vonWurzel: boolean;
}

/**
 * Die ganze Weg-Entscheidung an EINER Stelle: welches Haus, und steht es auf
 * der Wurzel? `null` heißt „nichts zu zeigen" — dann geht es in die App.
 *
 * Warum das hier liegt und nicht im Einstieg: der Einstieg reicht das Ergebnis
 * nur noch als Ganzes weiter (`<PublicSpace {...ziel} />`). Damit kann das
 * `vonWurzel` unterwegs nicht verlorengehen — es gibt keine Stelle mehr, an der
 * jemand die Kennung nimmt und die Flagge vergisst. Vorher gab es die, und kein
 * Prüflauf hätte es gemerkt (gemessen in 1420am: die Mutation lief grün durch).
 */
export async function seitenZiel(pfad: string): Promise<SeitenZiel | null> {
  const slug = extractSlug(pfad);
  if (slug) return { slug, vonWurzel: false };
  const wurzel = await rootSpaceSlug();
  return wurzel ? { slug: wurzel, vonWurzel: true } : null;
}

/**
 * Gibt es unter diesem Kürzel KEIN Haus? (2961h)
 *
 * nginx lässt jeden Pfad durch, der wie ein Kürzel aussieht — ob dahinter ein
 * Haus steht, weiß nur der Server. Sagt er klar 404, zeigt der Einstieg die
 * 404-Seite statt der Haus-Seite. Nur dieses eine klare Nein zählt (**P16**):
 * Netzfehler, 5xx oder eine ruhende Seite (`200 { dormant }`) sind `false`, und
 * `PublicSpace` sagt dann selbst, was los ist. Die zweite Anfrage derselben
 * Adresse in `PublicSpace` kommt aus dem Zwischenspeicher (60 s).
 */
export async function hausFehlt(slug: string): Promise<boolean> {
  try {
    const antwort = await fetch(`/public-space/${encodeURIComponent(slug)}`);
    return antwort.status === 404;
  } catch {
    return false;
  }
}

/**
 * Die 404-Seite als Text (2961h) — `public/404.html`, wie nginx sie jeder
 * unbekannten Adresse gibt (dort mit Status 404, darum zählt hier der Inhalt,
 * nicht der Status). `null`, wenn sie nicht kam oder nicht die 404-Seite ist.
 */
export async function fehlerseiteHolen(): Promise<string | null> {
  try {
    const antwort = await fetch("/404.html", { headers: { Accept: "text/html" } });
    const text = await antwort.text();
    return text.includes("Diese Seite gibt es nicht") ? text : null;
  } catch {
    return null;
  }
}
