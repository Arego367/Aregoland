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

/**
 * Vite plugin: prüft, dass jede Quelldatei im öffentlichen Bündel auch im
 * Suchbereich von `public.css` steht.
 *
 * Ohne diese Prüfung ist die Trennung leise kaputt zu machen: wer der Seite eine
 * weitere Komponente gibt und die `@source`-Zeile vergisst, bekommt eine Seite
 * OHNE deren Stile — auf dem Entwickler-Rechner nicht sichtbar (der Dev-Server
 * kennt die Aufteilung nicht), sondern erst live. Der Bau weiß es besser: hier
 * ist der Modul-Graph fertig, also lässt sich beides vergleichen.
 */
function quellenAbdeckungPruefen(): Plugin {
  return {
    name: 'aregoland-public-source-coverage',
    apply: 'build',
    generateBundle(_options, bundle) {
      const css = readFileSync(PUBLIC_CSS, 'utf-8');
      // `@source '…'` bzw. `@source "…"` — die Pfade sind relativ zu public.css.
      const muster = [...css.matchAll(/@source\s+['"]([^'"]+)['"]/g)]
        .map((m) => path.resolve(path.dirname(PUBLIC_CSS), m[1]));

      const fehlend: string[] = [];
      for (const teil of Object.values(bundle)) {
        if (teil.type !== 'chunk') continue;
        for (const id of Object.keys(teil.modules)) {
          // Nur eigene Quelldateien: node_modules bringen ihre Stile selbst mit,
          // und virtuelle Module (\0…) haben keine Datei.
          if (!id.startsWith(projectDir) || id.includes('node_modules') || id.startsWith('\0')) continue;
          if (!/\.(tsx|ts|jsx|js)$/.test(id)) continue;
          if (muster.some((p) => id === p || abdeckt(p, id))) continue;
          fehlend.push(path.relative(projectDir, id));
        }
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
    quellenAbdeckungPruefen(),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(projectDir, './src'),
    },
  },
}))
