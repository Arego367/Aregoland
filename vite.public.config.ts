import { defineConfig } from 'vite'
import path from 'path'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

/**
 * Eigener Bau für die öffentliche Haus-Seite `aregoland.eu/<kürzel>`
 * (Deckblatt 1163).
 *
 * WARUM EIN ZWEITER BAU statt eines zweiten Einstiegs in vite.config.ts:
 * Ein Rollup-Lauf hat EINEN Modul-Graph. Sobald zwei Einstiege dieselbe
 * Bibliothek anfassen — und React, die Symbole und `MediaOverlay` fasst hier
 * jeder an —, landet das Geteilte in einem gemeinsamen Stück. Bei uns war
 * dieses Stück `unterbau` (der gesamte Start-Rumpf der App, 1,74 MB): die
 * öffentliche Seite lud ihn mit, obwohl sie nichts daraus braucht. Rollup führt
 * beim Laden eines Stücks jeden Modul-Rumpf darin aus — ein Besucher, der nur
 * ein Impressum lesen wollte, lud also die halbe App (P10).
 *
 * Getrennte Bauten heilen das an der Wurzel: der öffentliche Graph kennt den
 * App-Code gar nicht. Nebenbei fällt die Symbol-Bibliothek von 135 kB auf die
 * siebzehn wirklich benutzten Symbole, weil der Baum ohne die App abgeschüttelt
 * wird.
 *
 * AUFGERUFEN WIRD DAS NICHT VON HAND. `vite.config.ts` startet diesen Bau am
 * Ende des App-Baus selbst (`oeffentlicheSeiteBauenPlugin`). Jeder bestehende
 * Weg, der die App baut — Deploy, Desktop, Android —, baut damit auch die
 * öffentliche Seite, ohne dass jemand einen zweiten Befehl kennen muss.
 */
const projectDir = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

/** Die Stil-Datei mit dem Suchbereich der öffentlichen Seite. */
const PUBLIC_CSS = path.resolve(projectDir, 'src/styles/public.css');

/** Der Wortschatz-Apparat der App — genau das, was hier draussen bleiben soll. */
const WORTSCHATZ_DIR = path.resolve(projectDir, 'src/i18n') + path.sep;

/** 6785: welche unserer Sprachen der Browser spricht — eine Regel für alle, ohne einen einzigen Text und ohne Import. */
const SPRACH_REGEL = path.join(WORTSCHATZ_DIR, 'device-language.ts');

/**
 * Vite plugin: die zwei Riegel des öffentlichen Bündels.
 *
 *   1. Jede Quelldatei darin steht auch im Suchbereich von `public.css` —
 *      sonst käme die Seite ohne die Stile dieser Datei heraus.
 *   2. Der Wortschatz-Apparat der App ist NICHT darin — sonst wäre der eigene
 *      Bau umsonst (Deckblatt 1424).
 *
 * Beide Fehler sind leise: wer der Seite eine weitere Komponente gibt und die
 * `@source`-Zeile vergisst — oder eine mitbringt, die im Verborgenen
 * `useTranslation` benutzt —, merkt auf dem eigenen Rechner nichts davon (der
 * Dev-Server kennt die Aufteilung nicht), sondern erst live. Der Bau weiß es
 * besser: hier ist der Modul-Graph fertig, also lässt sich beides nachsehen.
 */
function oeffentlichesBuendelPruefen(): Plugin {
  return {
    name: 'aregoland-public-bundle-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      const css = readFileSync(PUBLIC_CSS, 'utf-8');
      // `@source '…'` bzw. `@source "…"` — die Pfade sind relativ zu public.css.
      const muster = [...css.matchAll(/@source\s+['"]([^'"]+)['"]/g)]
        .map((m) => path.resolve(path.dirname(PUBLIC_CSS), m[1]));

      const fehlend: string[] = [];
      const wortschatz: string[] = [];
      for (const teil of Object.values(bundle)) {
        if (teil.type !== 'chunk') continue;
        for (const id of Object.keys(teil.modules)) {
          // Nur eigene Quelldateien: node_modules bringen ihre Stile selbst mit,
          // und virtuelle Module (\0…) haben keine Datei.
          if (!id.startsWith(projectDir) || id.includes('node_modules') || id.startsWith('\0')) continue;
          if (!/\.(tsx|ts|jsx|js)$/.test(id)) continue;
          if (id.startsWith(WORTSCHATZ_DIR) && id !== SPRACH_REGEL) wortschatz.push(path.relative(projectDir, id));
          if (muster.some((p) => id === p || abdeckt(p, id))) continue;
          fehlend.push(path.relative(projectDir, id));
        }
      }

      // Der zweite Riegel: der Wortschatz-Apparat gehört nicht in dieses
      // Bündel. Er ist der Grund, warum es diesen Bau überhaupt gibt — die
      // 27 Sprachdateien samt Nachschlagewerk wiegen mehr als die ganze Seite.
      // Und er kommt nie geradeheraus herein, sondern immer über eine
      // Komponente, die harmlos aussieht: `TextField` zog ihn über
      // `useTranslation` mit, `DateTimePickers` tut es bis heute. Wer den
      // Baustein baut, sieht auf seinem Rechner nichts davon (der Dev-Server
      // kennt die Aufteilung nicht) — erst hier ist der Modul-Graph fertig
      // (Deckblatt 1424).
      if (wortschatz.length) {
        throw new Error(
          `[Öffentliche Seite] Der Wortschatz-Apparat der App ist im Bündel gelandet:\n` +
          [...new Set(wortschatz)].map((f) => `    ${f}`).join('\n') +
          `\n\n  Die Seite soll ohne ihn auskommen (P10) — ein Besucher, der ein Impressum ` +
          `lesen will, lädt nicht die 27 Sprachdateien der App.\n` +
          `  Meist zieht ihn eine Komponente herein, die man ihr nicht ansieht. Den Weg ` +
          `dorthin findet man über die Import-Kette der zuletzt hinzugefügten Datei.\n` +
          `  Ein Baustein, der eigene Texte hat, bekommt sie von aussen gereicht statt sie ` +
          `sich zu holen — Vorbild ist das Eingabefeld (0.1.37, TextFieldCore.tsx + ` +
          `public-page/plain.tsx).\n` +
          `  Die Seite hat eigene Worte in 27 Sprachen (src/public-page/words.ts, 6785); ` +
          `ein Besucher lädt davon genau eine.`,
        );
      }

      if (fehlend.length) {
        throw new Error(
          `[Öffentliche Seite] Diese Dateien liegen im Bündel, stehen aber nicht im Suchbereich ` +
          `von src/styles/public.css:\n` +
          fehlend.map((f) => `    ${f}`).join('\n') +
          `\n\n  Tailwind erzeugt nur Klassen, die es in einer @source-Datei findet — die Seite ` +
          `käme also ohne die Stile dieser Dateien heraus.\n` +
          `  Eine @source-Zeile je Datei in src/styles/public.css nachtragen (Deckblatt 1163).`,
        );
      }
    },
  };
}

/** Deckt ein `@source`-Muster (ggf. mit `*`) diese Datei ab? */
function abdeckt(muster: string, datei: string): boolean {
  if (!muster.includes('*')) return false;
  const regex = new RegExp(
    '^' + muster
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '(?:.*/)?')
      .replace(/\*/g, '[^/]*')
      .replace(/\{([^}]*)\}/g, (_m, inner: string) => `(?:${inner.split(',').join('|')})`)
    + '$',
  );
  return regex.test(datei);
}

export default defineConfig(({ command }) => ({
  esbuild: {
    // Wie im App-Bau: nur der Produktions-Bau wirft console.*/debugger weg.
    drop: command === 'build' ? ['console', 'debugger'] : [],
  },
  // Der App-Bau hat `public/` schon in denselben Ordner kopiert. Ein zweites Mal
  // wäre nur Arbeit — und würde die Dateien überschreiben, während nginx sie
  // ausliefert.
  publicDir: false,
  build: {
    // In DENSELBEN Ordner wie der App-Bau, und der ist zu diesem Zeitpunkt schon
    // gefüllt: nichts leeren. Der Ordner kommt vom Aufrufer (`--outDir` des
    // App-Baus wird durchgereicht), darum hier kein fester Wert.
    emptyOutDir: false,
    rollupOptions: {
      input: { public: path.resolve(projectDir, 'public.html') },
    },
  },
  plugins: [
    oeffentlichesBuendelPruefen(),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(projectDir, './src'),
    },
  },
}))
