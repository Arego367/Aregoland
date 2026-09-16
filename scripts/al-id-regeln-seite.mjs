/**
 * al-id-regeln-seite.mjs — die öffentliche Seite `aregoland.eu/al-id-regeln`
 * aus der Bedienungs-Hilfe erzeugen (Deckblatt 1342fb).
 *
 * WOZU: Bei Startnext steht unter jedem Dankeschön ein Link auf „was darf ich
 * mir als ID nehmen". Wer dort klickt, hat noch kein Konto und keine App — die
 * Hilfe IN der App (BedienungTab) erreicht ihn also nicht: sie hängt an einem
 * Konto und filtert zusätzlich nach FSK-Stufe.
 *
 * WARUM ERZEUGT UND NICHT GETIPPT: Dieselbe Auskunft steht schon in
 * `public/bedienung/2 Mein Konto Bedienung.md`, Abschnitt „Deine AL-ID
 * aussuchen". Eine zweite, handgeschriebene Fassung wäre ein zweiter
 * Wahrheits-Ort — und genau der ist hier schon einmal auseinandergelaufen:
 * Doku-Quelle und `public/bedienung` drifteten, bis `sync-bedienung.mjs` den
 * Kopier-Schritt nachrüstete (542e). Wer die Regeln in der Bedienung ändert,
 * ändert damit die Seite; etwas nachzuziehen gibt es nicht.
 *
 * WARUM INS BAU-ERGEBNIS UND NICHT NACH `public/`: Der Bedienungs-Spiegel wird
 * von AL automatisch nachgezogen, wenn der CEO die Doku ändert
 * (`dokuAutoCommit.ts` → `syncBedienungToApp`). Der committet aber AUSDRÜCKLICH
 * nur `public/bedienung` — dreimal explizit im Pfad. Eine erzeugte Datei
 * daneben würde geschrieben und nie committet: sie läge im Arbeitsbaum, während
 * live die alte Fassung steht, und niemand bekäme es mit. Als Bau-Ergebnis kann
 * das nicht passieren — die Seite entsteht bei jedem Bau frisch aus der Quelle,
 * die ohnehin committet und ausgeliefert wird.
 */
import { readFileSync } from 'fs'

/** Der Abschnitt, der die Seite füllt. Steht als `### …` in der Bedienung. */
export const QUELL_DATEI = 'public/bedienung/2 Mein Konto Bedienung.md'
export const QUELL_ABSCHNITT = 'Deine AL-ID aussuchen'

/** Der Pfad, unter dem die Seite live steht — an vier Stellen dieselbe Zeichenkette. */
export const SEITEN_PFAD = 'al-id-regeln'

/**
 * Den Abschnitt aus dem Markdown schneiden: ab seiner `###`-Zeile bis zur
 * nächsten Überschrift gleicher oder höherer Ebene.
 *
 * Wirft, wenn er fehlt. Das ist Absicht: eine leere Seite auszuliefern wäre der
 * stille Ausfall, eine rote Meldung beim Bauen der laute.
 */
export function abschnittHolen(markdown, ueberschrift = QUELL_ABSCHNITT) {
  const zeilen = String(markdown ?? '').split('\n')
  const start = zeilen.findIndex((z) => z.trim() === `### ${ueberschrift}`)
  if (start === -1) {
    throw new Error(
      `Abschnitt „${ueberschrift}" nicht gefunden. Wurde er in der Bedienung umbenannt? ` +
      `Dann hier UND in der Card 2.1.x nachziehen — die Seite lebt von dieser Überschrift.`,
    )
  }
  let ende = zeilen.length
  for (let i = start + 1; i < zeilen.length; i++) {
    if (/^#{1,3}\s/.test(zeilen[i])) { ende = i; break }
  }
  return zeilen.slice(start + 1, ende).join('\n').trim()
}

/** `<`, `&` und `"` unschädlich machen, BEVOR eigenes Markup eingesetzt wird. */
function escape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Die Zeichen-Auszeichnung einer Zeile: `**fett**` und `` `code` ``.
 * Erst escapen, dann Markup — sonst wäre ein `<` aus der Doku ein Loch.
 */
function zeileFormatieren(text) {
  return escape(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

/**
 * Markdown → HTML, für genau die Formen, die in diesem Abschnitt vorkommen:
 * Absätze, Aufzählungen, fett, Code. Kein Fremd-Paket (**P2**) — für vier
 * Formen wäre eines nicht zu rechtfertigen, und der Abschnitt ist unser eigener.
 *
 * Trifft eine Form auf, die hier nicht steht (Überschrift, Link, Bild, Tabelle),
 * WIRFT die Umwandlung, statt sie als rohen Text durchzureichen. Sonst stünde
 * eines Tages `[hier klicken](…)` wörtlich auf der Seite eines Käufers.
 */
export function markdownZuHtml(markdown) {
  const bloecke = String(markdown ?? '').trim().split(/\n\s*\n/)
  const raus = []
  for (const block of bloecke) {
    const zeilen = block.split('\n').map((z) => z.trim()).filter(Boolean)
    if (zeilen.length === 0) continue
    if (zeilen.every((z) => z.startsWith('* '))) {
      const punkte = zeilen.map((z) => `      <li>${zeileFormatieren(z.slice(2))}</li>`)
      raus.push(`    <ul>\n${punkte.join('\n')}\n    </ul>`)
      continue
    }
    const unbekannt = zeilen.find((z) => /^(#|>|\||\d+\.\s|!\[)/.test(z) || /\]\(/.test(z))
    if (unbekannt) {
      throw new Error(
        `Unbekannte Markdown-Form im Abschnitt: „${unbekannt.slice(0, 60)}". ` +
        `Der Wandler kennt nur Absätze, Aufzählungen, **fett** und \`code\` — ` +
        `entweder die Zeile umschreiben oder den Wandler erweitern.`,
      )
    }
    raus.push(`    <p>${zeileFormatieren(zeilen.join(' '))}</p>`)
  }
  return raus.join('\n')
}

/**
 * Der Stil-Block. Wortgleich aus `public/impressum.html` übernommen.
 *
 * Ja, das ist eine Dopplung — aber die bestehenden drei Rechts-Seiten doppeln
 * ihn schon untereinander, jede trägt ihren eigenen `<style>`. Eine geteilte
 * Stil-Datei einzuziehen wäre ein Umbau an vier Seiten und stand nicht im
 * Auftrag; hier dem Bestand zu folgen ist ehrlicher als einen vierten,
 * abweichenden Weg zu eröffnen.
 *
 * Exportiert, weil die zweite erzeugte Seite (`nutzungsbedingungen-seite.ts`)
 * ihn mitbenutzt, statt eine fünfte Kopie anzulegen.
 */
export const STIL = `
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: #111827;
      color: #e5e7eb;
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 760px; margin: 0 auto; padding: 0 1.25rem 4rem; }
    header.hero {
      background: linear-gradient(135deg, #2563eb 0%, #7c3aed 50%, #4338ca 100%);
      padding: 2.5rem 1.25rem 2rem;
      margin-bottom: 2rem;
    }
    header.hero .inner { max-width: 760px; margin: 0 auto; }
    header.hero a.back {
      display: inline-flex; align-items: center; gap: 0.4rem;
      color: rgba(255,255,255,0.85); text-decoration: none;
      font-size: 0.9rem; margin-bottom: 1rem;
    }
    header.hero a.back:hover { color: #fff; }
    header.hero h1 {
      margin: 0; font-size: 1.75rem; font-weight: 700; color: #fff;
      letter-spacing: -0.01em;
    }
    header.hero p.sub {
      margin: 0.5rem 0 0; color: rgba(255,255,255,0.85); font-size: 0.95rem;
    }
    h2 {
      color: #fff; font-size: 1.2rem; font-weight: 600;
      margin: 2rem 0 0.75rem; letter-spacing: -0.005em;
    }
    h2:first-of-type { margin-top: 0; }
    p { margin: 0 0 0.85rem; color: #d1d5db; }
    ul { margin: 0 0 0.85rem; padding-left: 1.25rem; color: #d1d5db; }
    ul li { margin-bottom: 0.4rem; }
    code {
      background: rgba(55, 65, 81, 0.5);
      padding: 0.1rem 0.35rem;
      border-radius: 0.25rem;
      font-size: 0.88em;
      color: #f3f4f6;
    }
    .meta {
      margin-top: 3rem;
      padding-top: 1.5rem;
      border-top: 1px solid rgba(75, 85, 99, 0.5);
      color: #9ca3af;
      font-size: 0.85rem;
    }
    a { color: #93c5fd; }
    a:hover { color: #bfdbfe; }
`.trimEnd()

/**
 * Die fertige Seite. `markdown` ist der Inhalt der Bedienungs-Datei.
 *
 * Der Rumpf trägt NUR den Abschnitt aus der Bedienung — kein zusätzlicher
 * erklärender Satz, den dann niemand mitpflegt. Was auf dieser Seite steht,
 * steht auch in der App, Wort für Wort.
 */
export function seiteBauen(markdown) {
  const inhalt = markdownZuHtml(abschnittHolen(markdown))
  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" href="/favicon.ico" />
  <title>Deine AL-ID aussuchen — Aregoland</title>
  <meta name="theme-color" content="#4f46e5" />
  <meta name="description" content="Welche AL-ID du dir in Aregoland nehmen kannst — und welche nicht." />
  <meta name="robots" content="index,follow" />
  <style>${STIL}
  </style>
</head>
<body>
  <header class="hero">
    <div class="inner">
      <a class="back" href="/">← Zurück zur Startseite</a>
      <h1>Deine AL-ID aussuchen</h1>
      <p class="sub">Deine Adresse in Aregoland — statt einer Telefonnummer.</p>
    </div>
  </header>

  <main class="wrap">
${inhalt}

    <p class="meta">
      Dieser Text steht wortgleich in der Hilfe der App, unter „Mein Konto“.
      Wie Aregoland mit deinen Daten umgeht, steht in der
      <a href="/datenschutz">Datenschutzerklärung</a>.
    </p>
  </main>
</body>
</html>
`
}

/** Bequemer Aufruf für den Bau: liest die Quelle und gibt die Seite zurück. */
export function seiteAusDatei(dateiPfad) {
  return seiteBauen(readFileSync(dateiPfad, 'utf-8'))
}
