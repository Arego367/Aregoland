import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import ar from './locales/ar.json';
import bg from './locales/bg.json';
import cs from './locales/cs.json';
import da from './locales/da.json';
import de from './locales/de.json';
import el from './locales/el.json';
import en from './locales/en.json';
import es from './locales/es.json';
import et from './locales/et.json';
import fi from './locales/fi.json';
import fr from './locales/fr.json';
import hr from './locales/hr.json';
import hu from './locales/hu.json';
import it from './locales/it.json';
import lt from './locales/lt.json';
import lv from './locales/lv.json';
import mt from './locales/mt.json';
import nl from './locales/nl.json';
import no from './locales/no.json';
import pl from './locales/pl.json';
import pt from './locales/pt.json';
import ro from './locales/ro.json';
import ru from './locales/ru.json';
import sk from './locales/sk.json';
import sl from './locales/sl.json';
import sv from './locales/sv.json';
import uk from './locales/uk.json';

const resources = {
  ar: { translation: ar },
  bg: { translation: bg },
  cs: { translation: cs },
  da: { translation: da },
  de: { translation: de },
  el: { translation: el },
  en: { translation: en },
  es: { translation: es },
  et: { translation: et },
  fi: { translation: fi },
  fr: { translation: fr },
  hr: { translation: hr },
  hu: { translation: hu },
  it: { translation: it },
  lt: { translation: lt },
  lv: { translation: lv },
  mt: { translation: mt },
  nl: { translation: nl },
  no: { translation: no },
  pl: { translation: pl },
  pt: { translation: pt },
  ro: { translation: ro },
  ru: { translation: ru },
  sk: { translation: sk },
  sl: { translation: sl },
  sv: { translation: sv },
  uk: { translation: uk },
};

function resolveInitialLanguage(): string {
  try {
    if (typeof localStorage === 'undefined') return 'de';
    const stored = localStorage.getItem('aregoland_language');
    if (stored && stored in resources) return stored;
  } catch {
    // localStorage kann in Privacy-Modi/SSR fehlen
  }
  return 'de';
}

// Zahlformen (Plural): i18next sucht je nach Zahl eine bestimmte Form —
// `_one`, `_few`, `_many`, `_other`. Unsere Texte geben nur zwei her, eine für
// „1" und eine für „alles andere"; Deutsch und Englisch brauchen genau die
// zwei. Andere Sprachen brauchen mehr: Rumänisch eine dritte für 2–19,
// Russisch und Polnisch drei, Arabisch sechs. Findet i18next die gesuchte Form
// nicht, sucht es in der Rückfall-Sprache weiter und landet bei Deutsch — dann
// steht „2 Mitglieder" mitten im rumänischen Satz.
//
// Darum füllen wir die fehlenden Formen einmal beim Start aus der vorhandenen
// „alles andere"-Form DERSELBEN Sprache auf. Bei manchen Zahlen stimmt die
// Grammatik dann nicht, aber der Satz bleibt in seiner Sprache — und das ist
// deutlich besser als ein deutscher Einschub. Die grammatisch richtigen Formen
// zieht der Wartungs-Loop in den Sprachdateien nach; deshalb wird hier nie
// überschrieben, was schon dasteht.
const PLURAL_SUFFIX = /^(.+)_(?:zero|one|two|few|many|other)$/;

type PluralSpot = { path: string[]; bases: string[] };

// Wo überhaupt Zahlformen stehen, lesen wir einmal aus dem Deutschen ab: es ist
// die Quelle, aus der alle anderen Sprachen übersetzt sind, also kennt keine
// Übersetzung eine Stelle, die hier fehlt. Sonst müssten bei jedem Start 27
// Sprachdateien komplett durchlaufen werden, um 27-mal dieselben 25 Stellen zu
// finden.
function collectPluralSpots(node: Record<string, unknown>, path: string[], out: PluralSpot[]): PluralSpot[] {
  const bases = new Set<string>();
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (value !== null && typeof value === 'object') {
      collectPluralSpots(value as Record<string, unknown>, [...path, key], out);
      continue;
    }
    const match = PLURAL_SUFFIX.exec(key);
    if (match) bases.add(match[1]);
  }
  if (bases.size > 0) out.push({ path, bases: [...bases] });
  return out;
}

const PLURAL_SPOTS = collectPluralSpots(de as unknown as Record<string, unknown>, [], []);

function fillMissingPluralForms(translation: Record<string, unknown>, suffixes: string[]): void {
  for (const spot of PLURAL_SPOTS) {
    let node: Record<string, unknown> | undefined = translation;
    for (const step of spot.path) {
      const next: unknown = node?.[step];
      node = next !== null && typeof next === 'object' ? (next as Record<string, unknown>) : undefined;
    }
    if (!node) continue;
    for (const base of spot.bases) {
      // Gibt es den Eintrag auch ganz ohne Endung, ist hier nichts zu tun: den
      // nimmt i18next von sich aus, wenn die gesuchte Form fehlt — also bleibt
      // der Satz ohnehin in seiner Sprache. Auffüllen würde ihn nur verdrängen
      // und bei „1" die Einzahl gegen die Mehrzahl tauschen.
      if (typeof node[base] === 'string') continue;
      // Quelle ist das „alles andere" derselben Sprache.
      const source = node[`${base}_other`];
      if (typeof source !== 'string') continue;
      for (const suffix of suffixes) {
        const key = `${base}${suffix}`;
        if (node[key] === undefined) node[key] = source;
      }
    }
  }
}

// EAA/WCAG 3.1.1 + 1.3.2: <html lang> muss die aktive Sprache nennen, und
// RTL-Sprachen (Arabisch) brauchen dir="rtl", sonst lesen Screenreader die
// falsche Sprache und das Layout spiegelt nicht. Codes hier müssen mit den
// registrierten `resources` übereinstimmen.
const RTL_LANGUAGES = new Set(['ar']);

function applyDocumentLanguage(lng: string): void {
  if (typeof document === 'undefined') return;
  const base = (lng || 'de').split('-')[0];
  document.documentElement.lang = base;
  document.documentElement.dir = RTL_LANGUAGES.has(base) ? 'rtl' : 'ltr';
}

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: resolveInitialLanguage(),
    fallbackLng: 'de',
    interpolation: {
      escapeValue: false,
    },
  });

// Erst nach `init`, weil erst dann feststeht, welche Formen i18next je Sprache
// nachschlägt. `pluralResolver` ist genau die Stelle, die beim Nachschlagen
// gefragt wird — würden wir die Formen woanders herleiten, könnten Auffüllen
// und Suchen auseinanderlaufen. Die Sprachdateien selbst bleiben unberührt:
// gefüllt wird nur die Fassung im Speicher.
try {
  const { pluralResolver } = i18n.services as { pluralResolver: { getSuffixes(lng: string): string[] } };
  for (const [lng, bundle] of Object.entries(resources)) {
    const suffixes = pluralResolver.getSuffixes(lng);
    if (Array.isArray(suffixes)) {
      fillMissingPluralForms(bundle.translation as unknown as Record<string, unknown>, suffixes);
    }
  }
} catch {
  // Kann das Auffüllen nicht laufen, bleibt es beim bisherigen Verhalten
  // (deutscher Rückfall) — die App startet trotzdem. Dass es wirklich läuft,
  // hält tests/plural-forms.smoke.mjs im Deploy-Gate fest.
}

applyDocumentLanguage(i18n.language);
i18n.on('languageChanged', applyDocumentLanguage);

export default i18n;
