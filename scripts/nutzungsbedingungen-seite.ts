/**
 * Die öffentliche Seite `aregoland.eu/nutzungsbedingungen` — beim Bauen aus
 * den deutschen App-Texten erzeugt (Deckblatt 1718).
 *
 * WOZU: DSA Art. 14 verlangt, dass die Bedingungen dastehen — auch für den,
 * der noch kein Konto hat. Die Hilfe IN der App erreicht ihn nicht.
 *
 * WARUM ERZEUGT UND NICHT GETIPPT: Die Datenschutzerklärung liegt in zwei
 * unabhängigen Fassungen (`public/datenschutz.html` und
 * `spaces.officialPrivacy*`), die ein eigener Prüflauf zusammenhalten muss.
 * Hier gibt es die zweite Fassung nicht: Aufbau aus
 * `src/app/lib/terms-of-service.ts`, Wortlaut aus `de.json` — dieselben
 * Quellen, die die App liest. Wer einen Absatz ändert, ändert die Seite mit.
 *
 * Vorbild und Stil: `al-id-regeln-seite.mjs`. Als `.ts`, weil der Aufbau eine
 * TypeScript-Datei aus `src/` ist; gelesen wird es von `vite.config.ts` und
 * dem Prüflauf unter `tsx`.
 */
import { readFileSync } from 'fs'
import { STIL } from './al-id-regeln-seite.mjs'
import {
  TERMS_DATE_KEY,
  TERMS_EMAIL_KEY,
  TERMS_NOTICE_LABEL_KEY,
  TERMS_NOTICE_TEXT_KEY,
  TERMS_SECTIONS,
  type TermsBlock,
} from '../src/app/lib/terms-of-service'

/** Der Pfad, unter dem die Seite live steht. */
export const SEITEN_PFAD = 'nutzungsbedingungen'

/** Die Quelle des Wortlauts. */
export const QUELL_DATEI = 'src/i18n/locales/de.json'

/** Die Überschrift der Seite — derselbe Text wie der Eintrag in der Hilfe. */
const TITEL_SCHLUESSEL = 'help.terms'

type Woerter = Record<string, unknown>

function escape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Einen Text holen. Wirft, wenn er fehlt: eine Seite mit einem Loch oder mit
 * `spaces.officialTermsS3P2` im Klartext wäre der stille Ausfall.
 */
function text(woerter: Woerter, schluessel: string): string {
  let knoten: unknown = woerter
  for (const teil of schluessel.split('.')) {
    knoten = (knoten as Record<string, unknown> | undefined)?.[teil]
  }
  if (typeof knoten !== 'string' || knoten.trim() === '') {
    throw new Error(`Nutzungsbedingungen: Text „${schluessel}" fehlt in ${QUELL_DATEI}.`)
  }
  return knoten
}

/**
 * Auszeichnung im Text → HTML. Erst escapen, dann Markup: `<b>` wird dabei zu
 * `&lt;b&gt;` und erst danach zurück in `<strong>` gewandelt — ein anderes `<`
 * bleibt entschärft. `{{email}}` wird zur Adresse.
 *
 * Bleibt danach ein `{{…}}` oder ein `&lt;tag&gt;` stehen, kennt die App eine
 * Form, die diese Seite nicht kennt — dann WIRFT der Bau, statt die Klammern
 * wörtlich auszuliefern.
 */
export function zeileFormatieren(roh: string, email: string): string {
  const html = escape(roh)
    .replace(/&lt;b&gt;([\s\S]*?)&lt;\/b&gt;/g, '<strong>$1</strong>')
    .replace(/\{\{email\}\}/g, escape(email))
  const rest = html.match(/\{\{[^}]*\}\}|&lt;\/?[a-zA-Z][\w-]*&gt;/)
  if (rest) {
    throw new Error(
      `Nutzungsbedingungen: unbekannte Auszeichnung „${rest[0]}" in „${roh.slice(0, 60)}". ` +
      `Die Seite kennt nur <b>…</b> und {{email}} — Text umschreiben oder den Erzeuger erweitern.`,
    )
  }
  return html
}

function block(b: TermsBlock, woerter: Woerter, email: string): string {
  switch (b.kind) {
    case 'p':
      return `    <p>${zeileFormatieren(text(woerter, b.key), email)}</p>`
    case 'address':
      return `    <p>${escape(text(woerter, b.key)).split('\n').join('<br />\n      ')}</p>`
    case 'contact':
      return `    <p><strong>${escape(text(woerter, b.labelKey))}</strong> <a href="mailto:${escape(email)}">${escape(email)}</a></p>`
    case 'sub':
      return `    <h3>${escape(text(woerter, b.key))}</h3>`
    case 'ul':
      return `    <ul>\n${b.keys.map((k) => `      <li>${zeileFormatieren(text(woerter, k), email)}</li>`).join('\n')}\n    </ul>`
  }
}

/** Die fertige Seite aus dem Inhalt von `de.json`. */
export function seiteBauen(deJson: string): string {
  const woerter = JSON.parse(deJson) as Woerter
  const email = text(woerter, TERMS_EMAIL_KEY)
  const titel = escape(text(woerter, TITEL_SCHLUESSEL))
  const abschnitte = TERMS_SECTIONS.map((s) => [
    `    <h2>${escape(text(woerter, s.titleKey))}</h2>`,
    ...s.blocks.map((b) => block(b, woerter, email)),
  ].join('\n')).join('\n\n')

  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" href="/favicon.ico" />
  <title>${titel} — Aregoland</title>
  <meta name="theme-color" content="#4f46e5" />
  <meta name="description" content="Was in Aregoland gilt — und aus welchen Gründen wir etwas einschränken können." />
  <meta name="robots" content="index,follow" />
  <style>${STIL}
    h3 {
      color: #f3f4f6; font-size: 1rem; font-weight: 600;
      margin: 1.25rem 0 0.5rem;
    }
    .notice {
      background: rgba(245, 158, 11, 0.08);
      border: 1px solid rgba(245, 158, 11, 0.3);
      border-radius: 0.5rem;
      padding: 0.85rem 1rem;
      margin-bottom: 2rem;
      color: #fcd34d;
      font-size: 0.9rem;
    }
    .notice strong { color: #fde68a; }
  </style>
</head>
<body>
  <header class="hero">
    <div class="inner">
      <a class="back" href="/">← Zurück zur Startseite</a>
      <h1>${titel}</h1>
      <p class="sub">${escape(text(woerter, TERMS_DATE_KEY))}</p>
    </div>
  </header>

  <main class="wrap">
    <div class="notice">
      <strong>${escape(text(woerter, TERMS_NOTICE_LABEL_KEY))}</strong> ${escape(text(woerter, TERMS_NOTICE_TEXT_KEY))}
    </div>

${abschnitte}

    <p class="meta">
      Dieser Text steht wortgleich in der Hilfe der App.
      Wie Aregoland mit deinen Daten umgeht, steht in der
      <a href="/datenschutz">Datenschutzerklärung</a>, wer Aregoland betreibt, im
      <a href="/impressum">Impressum</a>.
    </p>
  </main>
</body>
</html>
`
}

/** Bequemer Aufruf für den Bau: liest die Quelle und gibt die Seite zurück. */
export function seiteAusDatei(dateiPfad: string): string {
  return seiteBauen(readFileSync(dateiPfad, 'utf-8'))
}
