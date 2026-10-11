/**
 * Übersetzungs-Nachschlagewerk — Eigenbau (Aufgabe 991a). Ersetzt `i18next`.
 *
 * Die Namen nach außen bleiben, wie sie waren (`t(kuerzel)`, `changeLanguage`,
 * `language`, `addResourceBundle`) — darum musste keine Seite in ihrer Struktur
 * angefasst werden. Gleiche Linie wie beim Dialog-/Menü- und Bewegungs-Ersatz.
 *
 * NACHGEBAUT ist nur, was die App wirklich nutzt (nachgezählt in 991a):
 *   * Kürzel nachschlagen — verschachtelt, mit Punkt getrennt (`spaces.title`).
 *   * Werte einsetzen — `{{name}}`, dazu `{{count, number}}` für Zahlen in der
 *     Schreibweise der jeweiligen Sprache.
 *   * Mehrzahl-Regeln der jeweiligen Sprache — über die im Browser eingebaute
 *     Tabelle (`Intl.PluralRules`), nicht über eine eigene Regel-Sammlung. Die
 *     Formen heißen wie bisher `_one`, `_few`, `_many`, `_other`, `_zero`.
 *   * Listen zurückgeben (`returnObjects`) — fünf Stück: Monate, zwei
 *     Wochentags-Listen, die Sicherheits-Fragen der Hilfe und die Regeln beim
 *     Gutschein-Einlösen.
 *   * Sprache umschalten ohne Neustart, und die 27 Sprachdateien nachladen wie
 *     bisher (der Lader steckt in `i18n.ts`, hier ist nur der Haken dafür).
 *
 * NICHT nachgebaut, weil nirgends benutzt: Namensräume, Kontext-Endungen,
 * Verschachtelung (`$t(…)`), Rückfall-Sprachen, Ordinalzahlen, eigene
 * Formatierer. Kommt so etwas später dazu, wird es hier ergänzt — und man
 * sieht beim Lesen, was das Werk kann.
 *
 * KEIN Rückfall auf eine andere Sprache (wie vorher): es ist immer nur eine im
 * Speicher, die Lücken sind beim Bauen aus dem Deutschen gefüllt
 * (`locale-complete.ts`). Fehlt ein Kürzel doch, macht `parseMissingKey` einen
 * lesbaren Text daraus — nie steht ein roher Schlüssel auf dem Schirm (R5).
 */

export type LocaleTree = Record<string, unknown>;

export interface TOptions {
  /** Zahl für die Mehrzahl-Regel — und zugleich ein einsetzbarer Wert. */
  count?: number;
  /**
   * Einmalig in EINER anderen Sprache nachschlagen, ohne die aktive zu
   * wechseln. Die App selbst braucht das nie (sie hat immer genau eine Sprache
   * im Speicher) — die Prüfläufe, die alle 27 gegeneinander messen, schon.
   */
  lng?: string;
  /** Text, der gilt, wenn das Kürzel fehlt. */
  defaultValue?: string;
  /** Listen/Bäume unverändert zurückgeben statt einen Text zu erwarten. */
  returnObjects?: boolean;
  [value: string]: unknown;
}

/**
 * Die Aufruf-Formen von `t`, wie sie in der App wirklich vorkommen:
 *   t(kuerzel)                          — der Regelfall
 *   t(kuerzel, { name: "Mia" })         — mit Werten
 *   t(kuerzel, "Notnagel")              — mit Text für den Fall, dass es fehlt
 *   t(kuerzel, { returnObjects: true }) — eine Liste statt eines Textes
 * Die Liste ist bewusst `unknown`: die fünf Aufrufstellen sagen selbst, was sie
 * erwarten, und alle übrigen bekommen sauber einen `string`.
 */
export interface TFunction {
  (key: string | string[], options: TOptions & { returnObjects: true }): unknown;
  (key: string | string[], defaultValue: string, options?: TOptions): string;
  (key: string | string[], options?: TOptions): string;
}

export type Listener = (language: string) => void;
type EventName = "languageChanged" | "added" | "initialized";

export interface LookupInit {
  /** Startsprache. */
  lng?: string;
  /** Fertige Bündel (Form wie bisher: `{ de: { translation: {…} } }`). */
  resources?: Record<string, { translation: LocaleTree }>;
  /**
   * Lädt eine Sprache nach. Darf NICHT werfen — wer nichts holen kann, gibt
   * zurück, was er hat (im Zweifel den Erst-Start-Wortschatz), damit die
   * Oberfläche nie ganz ohne Text dasteht.
   */
  load?: (language: string) => Promise<LocaleTree>;
  /** Was gilt, wenn ein Kürzel fehlt. Ohne das steht der rohe Schlüssel da. */
  parseMissingKey?: (key: string, defaultValue?: string) => string;
}

/** Reihenfolge der Mehrzahl-Formen — dieselbe wie bisher. */
const CATEGORY_ORDER: Record<string, number> = { zero: 0, one: 1, two: 2, few: 3, many: 4, other: 5 };

const PLACEHOLDER = /\{\{([^{}]+)\}\}/g;

function isTree(value: unknown): value is LocaleTree {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** `a.b.c` im Baum nachschlagen. `undefined`, wenn der Weg irgendwo endet. */
function readPath(tree: LocaleTree | undefined, path: string): unknown {
  if (!tree) return undefined;
  let node: unknown = tree;
  let from = 0;
  for (;;) {
    const dot = path.indexOf(".", from);
    const part = dot === -1 ? path.slice(from) : path.slice(from, dot);
    if (!isTree(node)) return undefined;
    node = (node as Record<string, unknown>)[part];
    if (dot === -1) return node;
    if (node === undefined) return undefined;
    from = dot + 1;
  }
}

/** Zweig für Zweig hineinschreiben, ohne Nachbarn zu verlieren. */
function mergeDeep(target: LocaleTree, source: LocaleTree, overwrite: boolean): void {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    if (isTree(value) && isTree(existing)) {
      mergeDeep(existing, value, overwrite);
    } else if (overwrite || existing === undefined) {
      target[key] = value;
    }
  }
}

export class Lookup {
  /** Die aktive Sprache. Steht sofort — noch bevor ihre Datei da ist. */
  language = "";
  isInitialized = false;

  private readonly store = new Map<string, LocaleTree>();
  private readonly listeners = new Map<EventName, Set<Listener>>();
  private readonly pluralRules = new Map<string, Intl.PluralRules>();
  private readonly numberFormats = new Map<string, Intl.NumberFormat>();
  private loader: ((language: string) => Promise<LocaleTree>) | null = null;
  private parseMissingKey: (key: string, defaultValue?: string) => string = (key, defaultValue) =>
    defaultValue ?? key;

  /** Zählt jede Änderung am Bestand — die React-Bindung hängt daran. */
  version = 0;
  /** Zählt jeden `changeLanguage`-Aufruf — nur der jüngste darf umschalten. */
  private changeGeneration = 0;

  async init(options: LookupInit = {}): Promise<void> {
    this.loader = options.load ?? null;
    if (options.parseMissingKey) this.parseMissingKey = options.parseMissingKey;
    for (const [code, bundle] of Object.entries(options.resources ?? {})) {
      this.store.set(code, bundle.translation);
    }
    this.language = options.lng ?? "";
    if (this.language && !this.store.has(this.language)) await this.fetch(this.language);
    this.isInitialized = true;
    this.version += 1;
    this.emit("initialized");
  }

  /* ------------------------------------------------------------ Nachschlagen */

  readonly t: TFunction = ((
    key: string | string[],
    second?: string | TOptions,
    third?: TOptions,
  ): unknown => {
    const options =
      typeof second === 'string' ? { ...(third ?? {}), defaultValue: second } : second;
    return this.lookup(key, options);
  }) as TFunction;

  /**
   * Wie {@link t}, gibt aber auch Listen/Bäume heraus. Getrennt, damit die
   * ganz überwiegende Zahl der Aufrufe (`t(kuerzel)` für einen Text) einen sauberen
   * `string` als Typ hat und niemand ihn erst prüfen muss.
   */
  lookup(key: string | string[], options?: TOptions): unknown {
    const keys = Array.isArray(key) ? key : [key];
    for (const candidate of keys) {
      const hit = this.resolve(candidate, options);
      if (hit === undefined) continue;
      if (typeof hit === "string") return this.interpolate(hit, options);
      if (options?.returnObjects) return this.interpolateDeep(hit, options);
      // Ein Zweig, wo ein Text erwartet wurde. Kein `[object Object]` auf den
      // Schirm — lieber denselben lesbaren Notnagel wie bei einem fehlenden
      // Kürzel.
      break;
    }
    const raw = Array.isArray(key) ? (key[key.length - 1] ?? "") : key;
    return this.interpolate(this.parseMissingKey(raw, options?.defaultValue), options);
  }

  /** Gibt es das Kürzel überhaupt? */
  exists(key: string, options?: TOptions): boolean {
    return this.resolve(key, options) !== undefined;
  }

  /**
   * Die Kandidaten in derselben Reihenfolge wie bisher: erst die
   * Null-Form (nur bei genau 0), dann die Form der Sprache, zuletzt das nackte
   * Kürzel. So gewinnt immer die genaueste vorhandene Fassung.
   */
  private resolve(key: string, options?: TOptions): unknown {
    const language = options?.lng || this.language;
    const tree = this.store.get(language);
    const count = options?.count;
    if (typeof count === "number" && Number.isFinite(count)) {
      if (count === 0) {
        const zero = readPath(tree, `${key}_zero`);
        if (zero !== undefined) return zero;
      }
      const form = readPath(tree, `${key}_${this.category(count, language)}`);
      if (form !== undefined) return form;
    }
    return readPath(tree, key);
  }

  /* ------------------------------------------------------------- Mehrzahl */

  /** Welche Mehrzahl-Form diese Sprache für diese Zahl nachschlägt. */
  private category(count: number, language: string): string {
    const rules = this.rulesFor(language);
    if (!rules) return count === 1 ? "one" : "other";
    return rules.select(count);
  }

  private rulesFor(language: string): Intl.PluralRules | null {
    const code = intlLocale(language);
    const cached = this.pluralRules.get(code);
    if (cached) return cached;
    try {
      const rules = new Intl.PluralRules(code);
      this.pluralRules.set(code, rules);
      return rules;
    } catch {
      return null;
    }
  }

  /**
   * Welche Endungen diese Sprache überhaupt nachschlägt — `["_one", "_other"]`
   * bei Deutsch, sechs Stück bei Arabisch. Braucht das Auffüllen der Zahlformen
   * (`plural-fill.ts`).
   */
  pluralSuffixes(language: string): string[] {
    const rules = this.rulesFor(language);
    const categories = rules ? [...rules.resolvedOptions().pluralCategories] : ["one", "other"];
    categories.sort((a, b) => (CATEGORY_ORDER[a] ?? 9) - (CATEGORY_ORDER[b] ?? 9));
    return categories.map((category) => `_${category}`);
  }

  /* --------------------------------------------------------- Werte einsetzen */

  private interpolate(text: string, options?: TOptions): string {
    if (!options || text.indexOf("{{") === -1) return text;
    return text.replace(PLACEHOLDER, (whole, inner: string) => {
      const comma = inner.indexOf(",");
      const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
      // Kein Wert übergeben → Platzhalter stehen lassen. Ihn stillschweigend zu
      // löschen wäre schlimmer: der Satz läse sich vollständig und wäre falsch.
      if (!Object.prototype.hasOwnProperty.call(options, name)) return whole;
      const value = options[name];
      if (value === undefined || value === null) return "";
      const format = comma === -1 ? "" : inner.slice(comma + 1).trim();
      if (format === "number" && typeof value === "number") {
        return this.formatNumber(value, (options.lng as string) || this.language);
      }
      return String(value);
    });
  }

  private interpolateDeep(node: unknown, options?: TOptions): unknown {
    if (typeof node === "string") return this.interpolate(node, options);
    if (Array.isArray(node)) return node.map((item) => this.interpolateDeep(item, options));
    if (isTree(node)) {
      const out: LocaleTree = {};
      for (const [key, value] of Object.entries(node)) out[key] = this.interpolateDeep(value, options);
      return out;
    }
    return node;
  }

  /** Zahl in der Schreibweise der Sprache (1.234 vs. 1,234). */
  private formatNumber(value: number, language: string): string {
    const code = intlLocale(language);
    let formatter = this.numberFormats.get(code);
    if (!formatter) {
      try {
        formatter = new Intl.NumberFormat(code);
      } catch {
        return String(value);
      }
      this.numberFormats.set(code, formatter);
    }
    return formatter.format(value);
  }

  /* ------------------------------------------------------------- Bestand */

  hasResourceBundle(language: string): boolean {
    return this.store.has(language);
  }

  getResourceBundle(language: string): LocaleTree | undefined {
    return this.store.get(language);
  }

  /** Welche Sprachen gerade im Speicher liegen. Im Betrieb genau eine. */
  loadedLanguages(): string[] {
    return [...this.store.keys()];
  }

  /**
   * Texte hineinlegen. `overwrite` entscheidet, ob ein frischer Stand einen
   * vorhandenen verdrängt (das tut der stille Nachzug vom Server).
   */
  addResourceBundle(language: string, data: LocaleTree, overwrite = false): void {
    const existing = this.store.get(language);
    if (!existing) this.store.set(language, { ...data });
    else mergeDeep(existing, data, overwrite);
    this.version += 1;
    this.emit("added", language);
  }

  /** Sprache vergessen und neu holen — für den zweiten Anlauf nach einem Fehlschlag. */
  async reloadResources(languages: string[]): Promise<void> {
    for (const language of languages) {
      this.store.delete(language);
      await this.fetch(language);
    }
  }

  /** Sprachen in den Speicher holen, ohne die aktive zu wechseln. */
  async loadLanguages(languages: string[]): Promise<void> {
    for (const language of languages) {
      if (!this.store.has(language)) await this.fetch(language);
    }
  }

  async changeLanguage(language: string): Promise<void> {
    // Zwei schnelle Wahlen: es gilt die letzte, nicht die, deren Bündel zuletzt
    // ankommt. Ein überholter Ladevorgang füllt nur noch den Speicher (P5-5).
    const generation = ++this.changeGeneration;
    if (!this.store.has(language)) await this.fetch(language);
    if (generation !== this.changeGeneration) return;
    this.language = language;
    this.version += 1;
    this.emit("languageChanged", language);
  }

  private async fetch(language: string): Promise<void> {
    if (!this.loader) return;
    const data = await this.loader(language);
    this.store.set(language, data);
    this.version += 1;
  }

  /* -------------------------------------------------------------- Ereignisse */

  on(event: EventName, listener: Listener): void {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
  }

  off(event: EventName, listener: Listener): void {
    this.listeners.get(event)?.delete(listener);
  }

  private emit(event: EventName, language = this.language): void {
    for (const listener of this.listeners.get(event) ?? []) {
      try {
        listener(language);
      } catch {
        // Ein hängender Zuhörer darf den Sprachwechsel nicht aufhalten.
      }
    }
  }
}

/** Eine eigene, unabhängige Instanz — für Prüfläufe, die mehrere vergleichen. */
/**
 * Welche `Intl`-Sprache zu einer App-Sprache gehört. Meist nur der Grund-Code —
 * außer Portugiesisch: `pt.json` ist europäisches Portugiesisch („ecrã",
 * „contacto"), `Intl` „pt" aber brasilianisches, und dort ist 0 Einzahl
 * („0 mensagem"). In Portugal ist 0 Mehrzahl (P5-4, Aufgabe 3205).
 */
const INTL_LOCALE: Record<string, string> = { pt: "pt-PT" };

function intlLocale(language: string): string {
  const code = language.split("-")[0] || "en";
  return INTL_LOCALE[code] ?? code;
}

export function createLookup(): Lookup {
  return new Lookup();
}
