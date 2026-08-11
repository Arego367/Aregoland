import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import fs from "node:fs";

// Was nicht ins Repo gehört, lintet auch niemand — .gitignore ist dafür die eine
// Quelle, statt einer zweiten Liste von Hand daneben.
//
// Anlass: `dist-app/` (der fertige Live-Build) stand in .gitignore, aber nicht in
// dieser Liste. eslint liest die .gitignore nicht von sich aus, hat sich also bei
// jedem `eslint .` die fertigen Bundles gegriffen — 4,6 MB zusammengepressten Code
// in ein paar Zeilen. Daran ist der Speicher gerissen (Abbruch mit "heap out of
// memory"), seit das Gate den Linter scharf schaltet: Deploy blockiert, ohne dass
// am Code etwas falsch war. Zwei getrennt gepflegte Listen laufen zwangsläufig
// auseinander, und die Lücke fällt erst auf, wenn sie kracht — darum nur noch eine.
//
// Wo git den Schrägstrich anders liest als eslint, wird übersetzt. Sonst greift ein
// Muster stillschweigend nicht: kein Fehler, nur ein Ordner mehr im Linter.
const gitignored = fs
  .readFileSync(new URL(".gitignore", import.meta.url), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => {
    const negated = line.startsWith("!");
    let pattern = negated ? line.slice(1) : line;
    if (pattern.startsWith("/")) {
      // "/dist" — bei git an die Wurzel geheftet. Bei eslint ist genau das der
      // Normalfall; der Schrägstrich vorne wäre dort nur ein Pfad-Teil und träfe nie.
      pattern = pattern.slice(1);
    } else if (!pattern.replace(/\/$/, "").includes("/")) {
      // "dist", "secrets/" — bei git auf JEDER Ebene, bei eslint nur an der Wurzel.
      // Steht ein Schrägstrich mitten im Muster ("daemon/data"), heftet git es
      // ohnehin an die Wurzel, dann passt es schon. Der Schrägstrich am Ende bleibt
      // dran: eslint versteht ihn und trifft damit nur Ordner, nie eine gleichnamige
      // Datei.
      pattern = `**/${pattern}`;
    }
    return negated ? `!${pattern}` : pattern;
  });

export default tseslint.config(
  {
    ignores: [
      // Build-Ausgaben, Fremd-Pakete, lokale Daten — siehe .gitignore.
      ...gitignored,
      // Der Rest liegt im Repo, wird aber bewusst nicht gelintet.
      "android",
      "desktop",
      "daemon",
      "deploy",
      "icon",
      "public",
      "signaling-server",
      "tests",
      "**/*.generated.ts",
      "vite.config.ts",
      "playwright.config.ts",
      "playwright.prod.config.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node-Umgebung für Konfig- und Hilfsskripte außerhalb von src/. Ohne diesen
    // Block kennt eslint dort process/console nicht und meldet no-undef.
    files: ["*.{js,mjs,cjs,ts}", "scripts/**/*.{js,mjs,cjs,ts}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    // Skripte, die einen echten Browser fahren (Playwright). Die Rückrufe von
    // `addInitScript`/`evaluate` sehen aus wie Teil des Skripts, laufen aber
    // drüben in der Seite — dort ist `localStorage`/`document`/`window` ganz
    // normales Seiten-JS, für eslint mit reinen Node-Globals dagegen `no-undef`.
    // Ein Skript, das keinen Browser hochfährt, gehört NICHT hier rein: sonst
    // fällt ein verirrtes `document` in einem reinen Node-Skript nicht mehr auf.
    // (`tests/` steht oben ganz auf der Ignorier-Liste und braucht das nicht.)
    files: ["scripts/check-split-runtime.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.worker,
        __GIT_HASH__: "readonly",
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      // Bestand pragmatisch lassen: explizite Lärm-Regeln aus
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-empty-object-type": "off",
      // @ts-nocheck/@ts-ignore verboten (true = verbieten): beide schalten die
      // Typprüfung still ab — @ts-nocheck sogar für die GANZE Datei, am
      // Typcheck des Gates (Phase 0, tests/core-flows-gate.sh) vorbei, ohne dass
      // irgendetwas meckert. NICHT "am Deploy-Build vorbei": der Deploy baut über
      // restart-frontend.sh mit `pnpm exec vite build` und prüft gar keine Typen.
      // @ts-expect-error bleibt erlaubt, aber nur mit Begründung: es gilt nur für
      // die nächste Zeile und meldet sich selbst, sobald es unnötig wird.
      // @ts-check schaltet Prüfung EIN und bleibt darum frei (false = erlaubt).
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-expect-error": "allow-with-description", "ts-ignore": true, "ts-nocheck": true, "ts-check": false },
      ],
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "no-useless-escape": "warn",
      "no-control-regex": "off",
      "no-misleading-character-class": "off",
      "prefer-const": ["warn", { destructuring: "all" }],
      "no-cond-assign": ["error", "except-parens"],
      "no-prototype-builtins": "off",
    },
  },
);
