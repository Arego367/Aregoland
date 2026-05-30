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

applyDocumentLanguage(i18n.language);
i18n.on('languageChanged', applyDocumentLanguage);

export default i18n;
