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

/**
 * THE SEND BOLTS (2148j, slice S2 of the door form 2148h).
 *
 * Every way out of this app has to answer „what if the other side is
 * offline?" and „when does the trying end?" (2148). The wire-tag table
 * (`src/app/lib/outbound-p2p.ts`) holds that for every p2p send — but only for
 * a send that goes through the primitive of the `P2PManager`. These three
 * rules hold that nothing starts sending BESIDE the known modules: a module
 * that is not listed below cannot open a data channel, cannot open a socket,
 * and cannot call our server. Whoever needs one lands in the list with a
 * reason. By module, not by call site (2148j).
 *
 * Three rules and not one `no-restricted-syntax`: a flat-config block that
 * lists exceptions REPLACES a rule's options, so one shared rule would let an
 * exception for one bolt switch off the other two — and the storage bolt with
 * them.
 */
const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

/** `window.x`, `globalThis.x`, `self.x`, also with `["x"]`. */
function isGlobalMember(node, name) {
  if (node?.type !== "MemberExpression") return false;
  const prop = node.computed
    ? node.property.type === "Literal" && node.property.value === name
    : node.property.type === "Identifier" && node.property.name === name;
  return prop && node.object.type === "Identifier" && GLOBAL_OBJECTS.has(node.object.name);
}

/**
 * Reports every reference to a global that no local declaration shadows. Both
 * places count: a configured global (`globals.browser`) is a variable of the
 * global scope, an unconfigured one stays in `through`.
 */
function globalReferences(context, name, report) {
  return {
    "Program:exit"(program) {
      const scope = context.sourceCode.getScope(program);
      for (const ref of scope.set.get(name)?.references ?? []) report(ref.identifier);
      for (const ref of scope.through) {
        if (ref.identifier.name === name) report(ref.identifier);
      }
    },
  };
}

const sendBolts = {
  rules: {
    "no-own-fetch": {
      meta: { type: "problem", schema: [], messages: { m: "No request to a server from this module: `fetch` is allowed only in the modules listed in `eslint.config.js` (2148j), each with its reason. A module that starts sending on its own lands there with one line saying what it sends." } },
      create(context) {
        const report = (node) => context.report({ node, messageId: "m" });
        return {
          ...globalReferences(context, "fetch", report),
          MemberExpression(node) { if (isGlobalMember(node, "fetch")) report(node); },
        };
      },
    },
    "no-own-websocket": {
      meta: { type: "problem", schema: [], messages: { m: "No socket from this module: `new WebSocket` is allowed only in the modules listed in `eslint.config.js` (2148j), each with its reason." } },
      create(context) {
        return {
          NewExpression(node) {
            const c = node.callee;
            if ((c.type === "Identifier" && c.name === "WebSocket") || isGlobalMember(c, "WebSocket")) {
              context.report({ node, messageId: "m" });
            }
          },
        };
      },
    },
    "no-disable": {
      meta: { type: "problem", schema: [], messages: { m: "A send bolt is not switched off at the call site: an exception belongs in the list in `eslint.config.js` with its reason (2148j). This covers a directive naming a `send/` rule, a blanket `eslint-disable`, and inline config for a `send/` rule." } },
      create(context) {
        return {
          Program() {
            for (const c of context.sourceCode.getAllComments()) {
              const t = c.value.trim();
              const d = /^eslint-disable(?:-next-line|-line)?(?:\s+([^]*))?$/.exec(t);
              const rules = d ? (d[1] ?? "").split(/\s--\s/)[0].trim() : null;
              const blanket = d && rules === "";
              const namesBolt = (d && /(^|[\s,])send\//.test(rules)) || (/^eslint\s/.test(t) && /(^|[\s,])send\//.test(t));
              if (blanket || namesBolt) context.report({ loc: c.loc, messageId: "m" });
            }
          },
        };
      },
    },
    "no-own-data-channel": {
      meta: { type: "problem", schema: [], messages: { m: "No peer line from this module: `new RTCPeerConnection`, `createDataChannel`, `ondatachannel` and `….channel.send(` are allowed only in the modules listed in `eslint.config.js` (2148j). A p2p send goes through the `P2PManager` and its wire-tag table." } },
      create(context) {
        const report = (node) => context.report({ node, messageId: "m" });
        const unwrap = (n) => (n?.type === "TSNonNullExpression" ? n.expression : n);
        const named = (n, name) => n && !n.computed && n.property?.type === "Identifier" && n.property.name === name;
        return {
          NewExpression(node) {
            const c = node.callee;
            if ((c.type === "Identifier" && c.name === "RTCPeerConnection") || isGlobalMember(c, "RTCPeerConnection")) report(node);
          },
          CallExpression(node) {
            const c = unwrap(node.callee);
            if (c?.type !== "MemberExpression") return;
            if (named(c, "createDataChannel")) report(node);
            if (named(c, "send") && named(unwrap(c.object), "channel")) report(node);
          },
          MemberExpression(node) { if (named(node, "ondatachannel")) report(node); },
        };
      },
    },
  },
};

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
      // 2648cy — the native shells' build output (gradle copies the web bundle
      // into native/android/app/build/…/assets). Ignored in their own
      // .gitignore, which `gitignored` (the root file only) does not read; on
      // the runner's kept checkout eslint then linted the minified bundle and
      // the gate fell with 16756 errors.
      "native/**/build",
      "native/**/.gradle",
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
      // Red, not a warning (2077). This rule warned at the exact line of a
      // shipped defect (Support #129 / 2037: an unstable callback re-ran the
      // "frontend is ready" effect on every render) — and the gate runs
      // `pnpm lint --quiet`, which drops warnings, so it never bit. The hits
      // that already stood on 25.09.2026 are listed per file and counted in
      // `eslint-suppressions.json` (ESLint's own bulk suppressions). A new hit
      // beyond a file's count is red, and so is a count that has dropped
      // without the file being pruned (`npx eslint . --prune-suppressions`) —
      // the list only ever shrinks. Never `--suppress-rule` again to get a new
      // hit through: that is the same warning again, one level quieter.
      "react-hooks/exhaustive-deps": "error",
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
      // ── Der Riegel gegen den direkten Speicher-Zugriff (Deckblatt 1409) ────
      //
      // `local-store.ts` ist der EINE ehrliche Schreibweg: er gibt zurück, ob
      // wirklich etwas abgelegt wurde, merkt sich den abgewiesenen Schlüssel für
      // die Status-Karte und legt den Stand aufs Nachhol-Brett. Solange
      // `localStorage.setItem` überall daneben aufrufbar bleibt, ist dieser Weg
      // eine BITTE an den nächsten Bauenden und kein Schutz (**S12**) — genau
      // die Lage, aus der die 94 stillen `catch { }` aus 1381/1409 entstanden
      // sind. Der Linter läuft in Phase 0 des Deploy-Gates, ist also scharf.
      //
      // Bewusst auf die EIGENSCHAFT statt auf `localStorage.setItem`: der
      // Zugriff läuft nicht immer über den globalen Namen. In
      // `cloud-backup-engine.ts` geht er über eine Variable (`store.setItem`),
      // und `window.localStorage.setItem` sähe eine Objekt-gebundene Regel
      // ebenfalls nie. Was hier trifft, muss sich erklären — auch wenn es am
      // Ende erlaubt ist.
      //
      // `sessionStorage` ist AUSDRÜCKLICH mit drin. Es ist ein anderer Speicher
      // (eine Sitzung lang, kein Nachhol-Brett, kein gemeinsamer Weg dorthin) —
      // aber es lehnt genauso ab, und ein stilles `catch` ist dort derselbe
      // Fehler. Es gibt dafür keinen fertigen Griff; wer ihn braucht, trägt
      // seine Datei unten als Ausnahme ein und schreibt den Grund dazu.
      //
      // Gegengeprüft, dass der Riegel wirklich beißt (nicht geschätzt): eine
      // eingebaute Probe `localStorage.setItem(…)` wird gemeldet, und der Umweg
      // `s["setItem"](…)` ebenfalls — `no-restricted-properties` sieht auch den
      // eckigen Zugriff, ein eigener Syntax-Selektor dafür wäre doppelt.
      "no-restricted-properties": [
        "error",
        {
          property: "setItem",
          message:
            "Nicht direkt in den Speicher schreiben: `writeLocal`/`writeLocalList` aus `src/app/lib/local-store.ts` benutzen — die melden, ob es wirklich geklappt hat (1409). Muss eine Stelle blind bleiben (Hintergrund-Marker, `sessionStorage`), gehört sie mit Grund in die Ausnahme-Liste in `eslint.config.js`, nicht in ein eslint-disable an der Fundstelle.",
        },
      ],
      // ── Am Geräte-Tresor vorbei lesen (1841a, `0 App Module.md` 0.88) ───────
      //
      // Der Tresor beantwortet `localStorage` über `Storage.prototype`
      // (getItem, key, length). Zwei Schreibweisen gehen daran vorbei und lesen
      // den ROHEN Browser-Speicher: der Index-Zugriff `localStorage[x]` bzw.
      // `localStorage.x` und `Object.keys/entries/values(localStorage)`. Beide
      // liefern die versiegelten Namen und Werte — eine Stelle, die so liest,
      // findet ihre Daten nicht mehr, und niemand merkt warum.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.name='localStorage'][computed=true], MemberExpression[object.property.name='localStorage'][computed=true], MemberExpression:not([property.name=/^(getItem|setItem|removeItem|clear|key|length)$/]) > TSAsExpression.object Identifier[name='localStorage']",
          message:
            "Kein Index-Zugriff auf `localStorage`: er liest am Geräte-Tresor vorbei den versiegelten Rohbestand (0.88). `localStorage.getItem`/`key(i)`/`length` benutzen.",
        },
        {
          selector:
            "MemberExpression[object.name='localStorage'][computed=false]:not([property.name=/^(getItem|setItem|removeItem|clear|key|length)$/]), MemberExpression[object.property.name='localStorage'][computed=false]:not([property.name=/^(getItem|setItem|removeItem|clear|key|length)$/])",
          message:
            "Nur die Methoden von `Storage` auf `localStorage`: ein benannter Eintrag (`localStorage.x`) liest am Geräte-Tresor vorbei den versiegelten Rohbestand (0.88).",
        },
        {
          selector:
            "CallExpression[callee.object.name='Object'][callee.property.name=/^(keys|entries|values|getOwnPropertyNames)$/] > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage']).arguments",
          message:
            "`Object.keys(localStorage)` liest am Geräte-Tresor vorbei die versiegelten Namen (0.88). Über `localStorage.key(i)` bis `localStorage.length` gehen.",
        },
        {
          selector:
            "ForInStatement > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage']).right, BinaryExpression[operator='in'] > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage']).right, SpreadElement > :matches(Identifier[name='localStorage'], MemberExpression[property.name='localStorage'])",
          message:
            "`for … in localStorage`, `x in localStorage` und `{...localStorage}` lesen am Geräte-Tresor vorbei die versiegelten Namen (0.88). `localStorageKeys()` aus `local-store.ts` oder `getItem` benutzen.",
        },
      ],
    },
  },
  {
    // ── Die Ausnahmen vom Riegel oben, jede mit ihrem Grund ─────────────────
    //
    // Die Begründung steht HIER und nicht als Unterdrückung an der Fundstelle:
    // so steht die vollständige Liste an einer Stelle, und wer eine neue
    // aufmachen will, muss sie hier eintragen — sichtbar für jeden, der die
    // Regel liest.
    files: [
      // Der ehrliche Schreibweg selbst. Hier MUSS der direkte Zugriff stehen.
      "src/app/lib/local-store.ts",
      // (Bis 1685 standen hier `weather.ts`, `chat-media.ts` und
      // `outbox-stall-check.ts` — Hintergrund-Marker, die bewusst am ehrlichen
      // Weg vorbei schrieben, damit sie den Zähler des Verteilers nicht bewegen.
      // Sie gehen jetzt durch `writeLocalBackground` in `local-store.ts`: dasselbe
      // stille Verhalten, aber durch die Speicher-Tür, die die Reichweite des
      // Schlüssels verlangt.)
      // `sessionStorage` — eine Sitzung lang, überlebt keinen Neustart und hat
      // darum kein Nachhol-Brett. Es gibt keinen gemeinsamen Griff dorthin; die
      // drei Stellen sind Merker, deren Verlust folgenlos ist (ein Hinweis
      // doppelt, eine Sprachwahl beim Neuladen weg, eine Neulade-Bremse fällt
      // auf „nicht neu laden" zurück — die sichere Seite).
      "src/i18n/i18n.ts",
      "src/app/hooks/use-child-actions.ts",
      "src/app/screen-chunks.ts",
      // Der Sicherungs-Motor spricht mit einem KVStore, nicht mit dem Speicher:
      // `KVStore.setItem` GIBT seit 1409g zurück, ob abgelegt wurde, und die
      // eine echte Umsetzung (`localStorageKVStore`) ruft intern `writeLocal`.
      // Der Riegel sieht die Variable trotzdem — darum steht die Datei hier und
      // nicht stillschweigend außerhalb.
      "src/app/lib/cloud-backup-engine.ts",
      // Der Geräte-Tresor (0.88) ist die Schicht UNTER dem ehrlichen
      // Schreibweg: er ersetzt `Storage.prototype.setItem` durch die Fassung,
      // die versiegelt ablegt, und schreibt dafür selbst roh in den Speicher.
      // (Bis 1841a stand hier der native Spiegel, der `setItem` umhüllte; er
      // hängt jetzt am Tresor und schreibt nichts mehr in den Browser-Speicher.)
      "src/app/lib/vault/local-vault.ts",
    ],
    rules: {
      "no-restricted-properties": "off",
    },
  },
  {
    // ── The send bolts (2148j) — see `sendBolts` above ─────────────────────
    files: ["src/**/*.{ts,tsx}"],
    plugins: { send: sendBolts },
    rules: {
      "send/no-own-fetch": "error",
      "send/no-own-websocket": "error",
      "send/no-own-data-channel": "error",
      "send/no-disable": "error",
    },
  },
  {
    // ── Allowed: the data channel (2148j) ───────────────────────────────────
    // A p2p send to a person goes through the `P2PManager` primitive and its
    // wire-tag table (`outbound-p2p.ts`); `tests/wire-tags.smoke.mjs` holds
    // that every channel send inside the manager sends a sealed frame.
    files: [
      // The pair line: builds the channel, and every send way seals through the primitive.
      "src/app/lib/p2p-manager.ts",
      // The line between my own devices (device sync), not to another person.
      "src/app/lib/device-sync-mesh.ts",
      // A 1:1 call's media connection; it opens no data channel.
      "src/app/lib/call-manager.ts",
      // A house call's media connection; it opens no data channel.
      "src/app/lib/space-call-manager.ts",
    ],
    rules: { "send/no-own-data-channel": "off" },
  },
  {
    // ── Allowed: a socket of its own (2148j) ────────────────────────────────
    files: [
      // The one shared signaling line (rooms, relay, presence).
      "src/app/lib/signaling-mux.ts",
      // The main inbox line of this device.
      "src/app/hooks/use-inbox-listener.ts",
      // One short line per message to another device's inbox (`relayToInbox`).
      "src/app/lib/inbox-relay.ts",
      // The house line (space chat, version probe, join) and the house admin line.
      "src/app/components/SpacesScreen.tsx",
      // The line into a house room for MLS commits.
      "src/app/lib/mls/commit-broadcast.ts",
      // The house call's signaling line.
      "src/app/lib/space-call-manager.ts",
      // The house helper's subscribe line.
      "src/app/lib/space-helper.ts",
      // The unauthenticated line of a public calendar subscription.
      "src/app/lib/calendar-subscription-socket.ts",
    ],
    rules: { "send/no-own-websocket": "off" },
  },
  {
    // ── Allowed: requests to a server (2148j) ───────────────────────────────
    // By module, not by call site. Most of these are requests from the person
    // in front (P20/P14 answer there); a module that starts sending on its own
    // lands here with one line saying what it sends.
    files: [
      // Wrappers around `fetch` itself: they pass requests on, they send nothing of their own.
      "src/app/auth/device-lock.ts", // holds requests while the device is locked
      "src/app/lib/bundle-integrity.ts", // checks the bundle's own files
      "src/app/lib/diagnostics.ts", // the network probe counts requests
      "src/sw.ts", // the service worker passes the page's requests on
      // Identity and device of this account.
      "src/app/App.tsx", // `/whoami` at start
      "src/app/auth/account-deletion.ts", // `/account/delete`
      "src/app/auth/crypto.ts", // `/attestation/challenge`
      "src/app/auth/device-revocation.ts", // `/identity/revoke`, `/identity/revocation-check`
      "src/app/auth/device-suspension.ts", // `/identity/suspend`, `…-check`, `…-clear`
      "src/app/auth/device-trust.ts", // `/identity/confirm-device`
      "src/app/auth/identity.ts", // `/identity/*`, `/eudi/*`
      "src/app/auth/security-lock.ts", // `/version`
      "src/app/auth/share.ts", // `/code` (pairing code)
      "src/app/components/ProfileScreen.tsx", // `/whoami`
      "src/app/components/QRCodeScreen.tsx", // `/whoami`
      "src/app/components/settings/ShowThisDeviceCodePanel.tsx", // `/identity/unlink`
      "src/app/lib/account-existence.ts", // `/whoami/<id>`
      "src/app/lib/account-truth.ts", // `/whoami/<id>`
      "src/app/lib/device-hold.ts", // `/identity/device-hold`, `/child-settings/device-holds`, `/whoami`
      "src/app/lib/gdpr-export.ts", // `/account/export`
      "src/app/lib/nest-pairing.ts", // `/code/<code>`
      "src/app/lib/profiles.ts", // `/identity/separate`, `/identity/unlink`
      "src/app/lib/version-sync.ts", // `/version`
      "src/public-root.ts", // `/public-root`, `/public-space`
      // Contacts, directory, blocks.
      "src/app/components/AddContactScreen.tsx", // directory search
      "src/app/lib/contact-bans.ts", // `/contact-ban`
      "src/app/lib/contact-pairing.ts", // the contact order (`postWithRetry`)
      "src/app/lib/contact-request-policy.ts", // `/contact-request-policy`
      "src/app/lib/directory.ts", // `/directory`
      "src/app/lib/soft-blocks.ts", // `/soft-block`
      // Guardian and child settings.
      "src/app/components/settings/FamilyTab.tsx", // `/child-settings/*`, `/child-unlink`, `/child-remove-*`
      "src/app/lib/child-account-anchor.ts", // `/child-settings/account-anchor`
      "src/app/lib/child-link-requests.ts", // `/child-link`
      "src/app/lib/child-switches-send.ts", // `/child-settings`
      "src/app/lib/contact-grants.ts", // `/child-settings/approve-contact`
      "src/app/lib/fsk-actions.ts", // `/fsk/self-set`
      "src/app/lib/guardian-settings-send.ts", // `/child-settings/update`
      "src/app/lib/space-join-approval.ts", // `/child-settings/approve-space-join`
      // Houses.
      "src/app/components/PublicSpace.tsx", // `/public-space/<slug>` and its report
      "src/app/components/SpacesScreen.tsx", // `/invite`, `/space-call/<id>/info`, `/public-space`
      "src/app/lib/calendar-subscriptions.ts", // `/spaces/<id>/subscribe`, `…/calendar-broadcast`
      "src/app/lib/sender-key-distribution.ts", // `/space-sender-key-share`
      "src/app/lib/space-bans.ts", // `/space-ban`
      "src/app/lib/space-download-publish.ts", // `/spaces/<id>/downloads-broadcast`
      "src/app/lib/space-nodes.ts", // `/space-node`
      "src/app/lib/space-site-publish.ts", // `/spaces/<id>/site-*`
      "src/app/lib/space-truth.ts", // `/spaces/<id>/subscription`
      "src/app/lib/spaces-api.ts", // the house API, `/space-sync` among it (its answer: 2149)
      // Cloud, attachments, backup.
      "src/app/components/BoundDownloadViewer.tsx", // a bound download
      "src/app/lib/cloud-api.ts", // `/user-cloud-file/*`
      "src/app/lib/cloud-backup-transfer.ts", // backup bytes to the configured bucket
      "src/app/lib/cloud-oauth-pkce.ts", // the cloud provider's token endpoint
      "src/app/lib/cloud-storage-adapter.ts", // the configured cloud provider
      "src/app/lib/nest/nest-byte-transport.ts", // the own nest (`/nest/settings`, `/nest/objects`, `/nest/recovery`)
      "src/app/lib/nest/nest-piece-client.ts", // the own nest (`/nest/upload`, `/nest/object` in pieces)
      "src/app/lib/nest/nest-recovery.ts", // the own nest (`/nest/recovery`)
      "src/app/lib/nest/nest-sync-bridge.ts", // the own nest (`/nest/sync`)
      "src/app/lib/room-task-attachments.ts", // `/room-task-attachments/*` and the presigned bytes
      "src/app/lib/space-cloud-api.ts", // `/space-cloud-file/*`
      "src/app/lib/space-image-transfer.ts", // presigned house image bytes
      // Push and wake.
      "src/app/lib/reminder-sync.ts", // `/push/reminders`
      "src/app/lib/signal/guardian-targets.ts", // `/call/guardian-targets`
      "src/app/lib/signal/push-wakeup.ts", // `/push/*` (wake, call, accept, reject, cancel)
      "src/app/lib/web-push.ts", // `/push/register`, `/push/vapid-public-key`
      "src/app/lib/p2p-manager.ts", // `/turn-credentials`
      // Support.
      "src/app/lib/support-message.ts", // `/support/message` — the support window (2729)
      "src/app/lib/support-tickets.ts", // `/support/answers` and its receipt (2729x)
      // Outside our server, read only.
      "src/app/lib/link-safety-lists.ts", // public phishing and malware domain lists
      "src/app/lib/weather.ts", // Open-Meteo weather, air quality, marine, climate
    ],
    rules: { "send/no-own-fetch": "off" },
  },
);
